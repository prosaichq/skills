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

CONVERSION = "prosaic-xero-conversion"
BULK = "prosaic-xero-chart-templates"
CONVERSION_SOURCE = f"{CONVERSION}-v6"
BULK_PROJECT = "prosaic-bulk-chart-template-v3"
BULK_SOURCE = f"{BULK_PROJECT}/skills/{BULK}"
CONVERSION_FILES = (
    "SKILL.md",
    "references/code-map.md",
    "references/placement-review.md",
    "references/posting.md",
    "references/scripts.md",
    "references/setup-and-handoffs.md",
    "scripts/read_xero_exports.py",
)
BULK_FILES = (
    "SKILL.md",
    "assets/client-list-example.csv",
    "assets/review-page/index.html",
    "assets/review-page/rows.json",
    "assets/review-page/tabs.json",
    "assets/review-page/taxonomy.json",
    "references/review-and-save.md",
    "scripts/build_rows.py",
    "scripts/compare_saved.py",
    "scripts/group_charts.py",
    "scripts/rows_to_payloads.py",
)
REPOSITORY_FILES = {
    ".github/workflows/release.yml",
    ".githooks/pre-commit",
    ".gitignore",
    "LICENSE",
    "README.md",
    "changelog.md",
    "scripts/release.py",
    f"{BULK_PROJECT}/.claude-plugin/plugin.json",
    f"{BULK_SOURCE}/scripts/test_group_charts.py",
    f"{BULK_SOURCE}/scripts/test_review_page.py",
    f"{BULK_SOURCE}/scripts/test_review_workflow.py",
}
APPROVED_FILES = REPOSITORY_FILES | {
    f"{CONVERSION_SOURCE}/{name}" for name in CONVERSION_FILES
} | {f"{BULK_SOURCE}/{name}" for name in BULK_FILES}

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
        if json.loads(files[f"{BULK_SOURCE}/assets/review-page/{name}"]) != []:
            raise ValueError(f"Review-page {name} must be an empty array")
    example_text = files[f"{BULK_SOURCE}/assets/client-list-example.csv"].decode("utf-8")
    for row in csv.DictReader(io.StringIO(example_text)):
        if not row["entity"].startswith("Example "):
            raise ValueError("The client list must contain fictional examples only")
    return files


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
    match = re.fullmatch(rf"({CONVERSION}|{BULK})-(v[1-9][0-9]*)", tag)
    if not match:
        raise ValueError(f"Invalid release tag: {tag}")
    skill, version = match.groups()
    notes = release_notes(files["changelog.md"].decode("utf-8"), tag)
    output.mkdir(parents=True, exist_ok=True)
    if skill == CONVERSION:
        source, filenames = CONVERSION_SOURCE, CONVERSION_FILES
    else:
        source, filenames = BULK_SOURCE, BULK_FILES
    entries = {name: files[f"{source}/{name}"] for name in filenames}
    write_zip(output / f"{tag}.zip", {f"{skill}/{name}": body for name, body in entries.items()})
    if skill == CONVERSION:
        write_zip(output / f"{skill}-chatgpt-{version}.zip", entries)
    (output / f"{tag}.md").write_text(notes, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "build"))
    parser.add_argument("--tag")
    parser.add_argument("--output", type=Path, default=Path("dist"))
    args = parser.parse_args()

    try:
        files = checked_index()
        if args.command == "build":
            if args.tag:
                tags = [args.tag]
            else:
                # Preview the newest entry for each skill.
                headings = re.findall(r"(?m)^## (.+)$", files["changelog.md"].decode("utf-8"))
                tags = [
                    next((heading for heading in headings if heading.startswith(f"{skill}-v")), "")
                    for skill in (CONVERSION, BULK)
                ]
            for tag in tags:
                build(files, tag, args.output)
    except (KeyError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
