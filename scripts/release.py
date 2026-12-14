"""Check staged public files and build installable skill ZIPs."""
import argparse
import csv
import io
import json
import re
import stat
import subprocess
import zipfile
from pathlib import Path

SKILL = "conversions"
RELEASE_TAG = r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"
SKILL_SOURCE = f"skills/{SKILL}"
NODE_PACKAGE_FILES = (".yarnrc.yml", "package.json", "yarn.lock")
SKILL_FILES = (
    "SKILL.md",
    "assets/client-list-example.csv",
    "assets/review-page/index.html",
    "assets/review-page/rows.json",
    "assets/review-page/tabs.json",
    "assets/review-page/taxonomy.json",
    "references/batch-conversion.md",
    "references/bulk-template-creation.md",
    "references/code-map.md",
    "references/convert-entity.md",
    "references/placement-review.md",
    "references/posting.md",
    "references/review-and-save.md",
    "references/scripts.md",
    "references/setup-and-handoffs.md",
    "references/template-selection.md",
    "scripts/build_rows.py",
    "scripts/compare_saved.py",
    "scripts/group_charts.py",
    "scripts/plan-batch.ts",
    "scripts/plan-batch-cli.ts",
    "scripts/read_xero_exports.py",
    "scripts/read-xero-exports.ts",
    "scripts/xero-exports-cli.ts",
    "scripts/xero-chart.ts",
    "scripts/xero-ledger.ts",
    "scripts/rows_to_payloads.py",
)
PACKAGES = {
    SKILL: SKILL_FILES,
    "fast-demo": ("SKILL.md",),
    "bulk-load": ("SKILL.md", "template.csv"),
}
REPOSITORY_FILES = {*NODE_PACKAGE_FILES,
    "tsconfig.json",
    f"{SKILL_SOURCE}/scripts/read-xero-exports.test.ts",
    f"{SKILL_SOURCE}/scripts/xero-exports.test.ts",
    ".github/workflows/release.yml",
    ".githooks/pre-commit",
    ".gitignore",
    "LICENSE",
    "README.md",
    "changelog.md",
    "scripts/release.py",
    ".claude-plugin/plugin.json",
    f"{SKILL_SOURCE}/scripts/test_comparatives.py",
    f"{SKILL_SOURCE}/scripts/test_group_charts.py",
    f"{SKILL_SOURCE}/scripts/test_match_accounts.py",
    f"{SKILL_SOURCE}/scripts/plan-batch.test.ts",
    f"{SKILL_SOURCE}/scripts/test_review_page.py",
    f"{SKILL_SOURCE}/scripts/test_review_workflow.py",
}
APPROVED_FILES = REPOSITORY_FILES | {
    f"skills/{skill}/{name}" for skill, names in PACKAGES.items() for name in names
}

PRIVATE_PATTERNS = {
    "email address": r"[\w.+%-]+@[\w.-]+\.[a-z]{2,}",
    "local path": r"(?:/(?:Users|home|private/tmp)/[^\s/\"']+|[A-Z]:[\\/]+Users[\\/]|~/\.(?:claude|codex)/)",
    "NZ bank account": r"\b\d{2}[- ]\d{4}[- ]\d{7}[- ]\d{2,3}\b",
    "UUID": r"\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b",
    "credential": r"(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|sk_(?:live|test)_[a-z0-9]{12,}|sk-(?:proj-)?[a-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)",
}


def git_bytes(*args):
    return subprocess.check_output(["git", *args])


def checked_index():
    files = {}
    entries = git_bytes("ls-files", "--stage", "-z").split(b"\0")
    for entry in filter(None, entries):
        metadata, raw_path = entry.split(b"\t", 1)
        path = raw_path.decode("utf-8")
        mode, blob, stage = metadata.decode("ascii").split()
        if path not in APPROVED_FILES:
            raise ValueError("Found a tracked path outside the approved source list. Review git status.")
        if mode not in {"100644", "100755"} or stage != "0":
            raise ValueError(f"Expected a regular, resolved file at {path}")
        body = git_bytes("cat-file", "blob", blob)
        for line_number, line in enumerate(body.decode("utf-8").splitlines(), 1):
            for label, pattern in PRIVATE_PATTERNS.items():
                if re.search(pattern, line, re.IGNORECASE):
                    raise ValueError(f"{path}:{line_number}: possible {label}. Review the staged file.")
        files[path] = body

    missing = APPROVED_FILES - files.keys()
    if missing:
        raise ValueError(f"Missing staged files: {', '.join(sorted(missing))}")

    for name in ("rows.json", "tabs.json"):
        if json.loads(files[f"{SKILL_SOURCE}/assets/review-page/{name}"]) != []:
            raise ValueError(f"Review-page {name} must be an empty array")
    example_text = files[f"{SKILL_SOURCE}/assets/client-list-example.csv"].decode("utf-8")
    for row in csv.DictReader(io.StringIO(example_text)):
        if not row["entity"].startswith("Example "):
            raise ValueError("The client list must contain fictional examples only")
    return files


def latest_tag(files):
    changelog = files["changelog.md"].decode("utf-8")
    heading = re.search(rf"(?m)^## ({RELEASE_TAG})$", changelog)
    if heading is None:
        raise ValueError("Add a version heading to changelog.md")
    return heading[1]


def release_notes(changelog, tag):
    for section in re.split(r"(?m)^## ", changelog)[1:]:
        heading, _, body = section.partition("\n")
        if heading == tag and body.strip():
            return body.strip() + "\n"
    raise ValueError(f"Add a nonempty '## {tag}' section to changelog.md")


def write_zip(destination, entries):
    with zipfile.ZipFile(destination, "w") as archive:
        for name, body in sorted(entries.items()):
            # Write only staged bytes. ZIP requires a timestamp, so use its minimum date.
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(entry, body, zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(destination) as archive:
        if archive.testzip() is not None or set(archive.namelist()) != entries.keys():
            raise ValueError(f"Archive verification failed for {destination.name}")


def build(files, tag, output):
    if not re.fullmatch(RELEASE_TAG, tag):
        raise ValueError(f"Expected a release tag in vMAJOR.MINOR.PATCH format, got: {tag}")
    notes = release_notes(files["changelog.md"].decode("utf-8"), tag)
    output.mkdir(parents=True, exist_ok=True)
    for skill, names in PACKAGES.items():
        entries = {name: files[f"skills/{skill}/{name}"] for name in names}
        if skill == SKILL:
            entries.update({name: files[name] for name in NODE_PACKAGE_FILES})
        write_zip(output / f"{skill}-{tag}.zip", {
            f"{skill}/{name}": body for name, body in entries.items()
        })
        write_zip(output / f"{skill}-chatgpt-{tag}.zip", entries)
    (output / f"{tag}.md").write_text(notes, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "version", "build"))
    parser.add_argument("--tag")
    parser.add_argument("--output", type=Path, default=Path("dist"))
    args = parser.parse_args()

    try:
        files = checked_index()
        if args.command == "version":
            print(latest_tag(files))
        elif args.command == "build":
            build(files, args.tag or latest_tag(files), args.output)
    except (KeyError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
