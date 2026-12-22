import ast
import runpy
from pathlib import Path

import pytest
from playwright.sync_api import Error

from typeworld_ime import IMEError, SCENARIOS, assert_ime, replay_ime

BUILDER = Path(__file__).resolve().parents[2] / "docs" / "builder" / "index.html"


def download(page, folder, case):
    page.goto(BUILDER.as_uri())
    page.select_option("#language", "python")
    page.select_option("#preset", case)
    assert "python -m pytest" in page.inner_text("#commands")
    with page.expect_download() as waiting:
        page.click("#save")
    file = waiting.value
    assert file.suggested_filename == "test_" + case.replace("-", "_") + ".py"
    path = folder / file.suggested_filename
    file.save_as(path)
    assert path.read_text(encoding="utf-8") == page.text_content("#code")
    return path


@pytest.mark.parametrize("case", (*SCENARIOS, "vi-enter"))
def test_generated_example(page, tmp_path, case):
    path = download(page, tmp_path, case)
    runpy.run_path(str(path))["test_composer"](page)
    assert page.locator("li").count() == 1


def test_export_local_page_and_quotes(page):
    page.goto(BUILDER.as_uri())
    page.select_option("#language", "python")
    page.click("#own")
    page.fill("#field", 'input[name="chat"]')
    page.fill("#url", "https://example.com")
    assert page.is_disabled("#save")
    page.fill("#url", "http://localhost:3000/test")
    text = """O'Brian "quote" \\ 日本 😀 </script>"""
    page.fill("#drafts", text)
    code = page.text_content("#code")
    tree = ast.parse(code)
    assert ast.literal_eval(tree.body[1].value)["expected"] == text
    assert 'page.goto("http://localhost:3000/test")' in code
    assert "</script>" not in code


def test_detect_early_send(page):
    page.set_content("<input><ul></ul>")
    field = page.locator("input")
    field.evaluate("""box => { box.onkeydown = e => {
        if (e.key === 'Enter' && !e.isComposing) {
            const tag = document.createElement('li');
            tag.textContent = box.value;
            document.querySelector('ul').append(tag);
        }
    }; }""")
    with pytest.raises(IMEError, match="before deliberate Enter"):
        assert_ime(field, "ja-webkit", page.locator("li").all_text_contents)
    assert page.locator("li").count() == 1


def test_existing_draft_survives(page):
    page.set_content('<input value="unfinished">')
    field = page.locator("input")
    with pytest.raises(Error, match="empty field"):
        replay_ime(field, "vi-telex")
    assert field.input_value() == "unfinished"


@pytest.mark.parametrize("guard_confirmation", [False, True])
def test_async_draft_save(page, guard_confirmation):
    page.set_content("""
        <textarea></textarea><ul></ul>
        <output data-state="ready" data-plain-enters="0">ready</output>
    """)
    field = page.locator("textarea")
    ready = page.locator("output")
    messages = page.locator("li").all_text_contents
    field.evaluate("""(box, guardConfirmation) => {
        const status = document.querySelector('output');
        box.onkeydown = async e => {
            if (e.key !== 'Enter' || e.isComposing) return;
            if (e.keyCode === 229 && guardConfirmation) return;
            e.preventDefault();
            if (e.keyCode !== 229) {
                status.dataset.plainEnters =
                    Number(status.dataset.plainEnters) + 1;
            }
            const draft = box.value;
            status.dataset.state = 'pending';
            status.textContent = 'pending';
            // Model a save whose completion is controlled by the fixture.
            await new Promise(resolve => {
                document.addEventListener('draft-saved', resolve, {once: true});
            });
            const item = document.createElement('li');
            item.textContent = draft;
            document.querySelector('ul').append(item);
            box.value = '';
            status.dataset.state = 'ready';
            status.textContent = 'ready';
        };
    }""", guard_confirmation)

    pending = []

    def settle():
        pending.append(ready.get_attribute("data-state"))
        if pending[-1] == "pending":
            page.evaluate("document.dispatchEvent(new Event('draft-saved'))")
        page.locator("output[data-state=ready]").wait_for()

    # A fabricated word and simulated post-composition Enter.
    case = dict(id="async-draft", updates=["zu", "zú", "zúmi"],
                expected="zúmi", confirm="after")
    if guard_confirmation:
        assert_ime(field, case, messages, settle=settle)
        assert pending == ["ready", "pending"]
        assert ready.get_attribute("data-plain-enters") == "1"
    else:
        with pytest.raises(IMEError, match="before deliberate Enter"):
            assert_ime(field, case, messages, settle=settle)
        assert pending == ["pending"]
        assert ready.get_attribute("data-plain-enters") == "0"
    assert messages() == ["zúmi"]
    assert field.input_value() == ""
