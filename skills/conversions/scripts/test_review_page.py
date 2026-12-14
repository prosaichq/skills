"""Run the review page in Chrome with synthetic data and an Artifact API stub.

Install Playwright for Python and Chrome, then run this file with Python.
No server, production data or hosted artifact is needed.
"""
import json
import os
import subprocess
import tempfile
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
ASSETS = Path(__file__).resolve().parent.parent / "assets" / "review-page"
TABS = [
    {"s": "t1", "n": "Test firm – Company", "country": "NZ", "workspaceId": "test-workspace"},
    {"s": "t2", "n": "Test firm – Farming", "country": "NZ", "workspaceId": "test-workspace"},
]
ROWS = [
    ["t1", "r1", "762", "Synthetic equipment", "NZ_GST_0_NONE", None, None, "762",
     "Choose a report category", None, None],
    ["t1", "r2", "800", "Synthetic rent", "NZ_GST_0_NONE", "exp.operating", None, "800", "", None, None],
    ["t2", "r1", "900", "Synthetic sales", "NZ_GST_0_NONE", "rev.trading", None, "900", "", None, None],
]
ARTIFACT_DB = """
window.savedDocs = {};
const collections = {}, documents = {};
const publish = path => {
  const collection = path.split('/')[0];
  if (collections[collection]) {
    const docs = Object.keys(savedDocs).filter(key => key.startsWith(collection + '/'))
      .map(key => ({id: key.split('/')[1], data: () => structuredClone(savedDocs[key])}));
    collections[collection]({docs});
  }
  if (documents[path]) documents[path]({exists: path in savedDocs, data: () => savedDocs[path]});
};
window.claude = {use: async () => ({
  collection: name => ({onSnapshot: fn => {collections[name] = fn; fn({docs: []});}}),
  doc: path => ({
    set: async value => {savedDocs[path] = structuredClone(value); publish(path);},
    delete: async () => {delete savedDocs[path]; publish(path);},
    onSnapshot: fn => {documents[path] = fn; publish(path);}
  })
})};
"""


def merge_review(rows, tabs, edits, approval):
    """Verify the saved browser approval with the published TypeScript command."""
    with tempfile.TemporaryDirectory() as folder:
        directory = Path(folder)
        for name, data in {"rows": rows, "tabs": tabs, "edits": edits, "approval": approval}.items():
            (directory / f"{name}.json").write_text(json.dumps(data), encoding="utf-8")
        result = subprocess.run(
            ["node", str(SCRIPTS / "chart-review-cli.ts"), "merge", folder,
             str(directory / "edits.json"), str(directory / "approval.json"), str(directory / "merged.json")],
            capture_output=True, text=True,
        )
        if result.returncode:
            raise ValueError(result.stderr)
        return json.loads((directory / "merged.json").read_text(encoding="utf-8"))


def route_assets(route, data=None):
    name = route.request.url.rsplit("/", 1)[-1]
    if data and name in data:
        route.fulfill(json=data[name])
    elif name in {"index.html", "rows.json", "tabs.json", "taxonomy.json"}:
        route.fulfill(path=ASSETS / name)
    else:
        route.fulfill(status=404, body="")


def main():
    from playwright.sync_api import expect, sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.environ.get("REVIEW_BROWSER", "chrome"))
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("https://review.test/**", lambda route: route_assets(route))
        page.goto("https://review.test/index.html")
        expect(page.get_by_text("No accounts.", exact=True)).to_be_visible()
        expect(page.get_by_role("tab")).to_have_count(0)
        expect(page.get_by_role("button", name="Approve templates")).to_be_disabled()
        assert json.loads((ASSETS / "rows.json").read_text()) == []
        assert json.loads((ASSETS / "tabs.json").read_text()) == []

        page.unroute("https://review.test/**")
        page.add_init_script(ARTIFACT_DB)
        data = {"rows.json": ROWS, "tabs.json": TABS}
        page.route("https://review.test/**", lambda route: route_assets(route, data))
        page.goto("https://review.test/index.html")
        expect(page.get_by_role("tab", name="Test firm – Company 2 accounts")).to_be_visible()
        page.get_by_role("tab", name="Test firm – Farming 1 accounts").click()
        expect(page.get_by_text("Synthetic sales", exact=True)).to_be_visible()
        page.get_by_role("tab", name="Test firm – Company 2 accounts").click()

        page.locator("tr[data-id=r1] td[data-c='3']").dblclick()
        page.locator("#popq").fill("office accumulated depreciation")
        page.locator("#popb .it").first.click()
        name = page.locator("tr[data-id=r1] td[data-c='1']")
        name.dblclick()
        name.locator("input").fill("Reviewed Café equipment")
        name.locator("input").press("Enter")
        page.get_by_role("button", name="Approve templates").click()
        expect(page.get_by_text("Approved", exact=True)).to_be_visible()
        approval = page.evaluate("savedDocs['meta/approval']")
        edits = page.evaluate("Object.entries(savedDocs).filter(([k]) => k.startsWith('edits/')).map(([,v]) => v)")
        reviewed = merge_review(ROWS, TABS, edits, approval)
        assert reviewed[0][3] == "Reviewed Café equipment"
        assert reviewed[0][6] == "ass.office.accumdep"

        name.dblclick()
        name.locator("input").fill("Changed after approval")
        name.locator("input").press("Enter")
        expect(page.get_by_role("button", name="Approve templates")).to_be_enabled()
        changed = page.evaluate("Object.entries(savedDocs).filter(([k]) => k.startsWith('edits/')).map(([,v]) => v)")
        try:
            merge_review(ROWS, TABS, changed, approval)
        except ValueError as error:
            assert "approval" in str(error)
        else:
            raise AssertionError("A changed row reused an earlier approval.")

        page.set_viewport_size({"width": 390, "height": 844})
        expect(page.get_by_role("tab")).to_have_count(2)
        expect(page.get_by_role("button", name="Approve templates")).to_be_visible()
        assert not errors, errors
        browser.close()
    print("Chrome verified the blank bundle, template tabs, edited rows, and approval invalidation.")


if __name__ == "__main__":
    main()
