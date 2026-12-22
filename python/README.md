# TypeWorld for Python

If someone presses Enter to choose 日本, a chat box should leave the word in their draft. A second Enter should send it once. TypeWorld tests both steps with a Playwright locator.

[Generate a pytest test](https://zorroson2110.github.io/typeworld-ime/builder/) · [Download the wheel](https://github.com/zorroson2110/typeworld-ime/releases/tag/python-v0.1.0)

In a Python 3.10+ virtual environment, run these commands.

```sh
python -m pip install pytest-playwright https://github.com/zorroson2110/typeworld-ime/releases/download/python-v0.1.0/typeworld_ime-0.1.0-py3-none-any.whl
python -m playwright install chromium
```

Choose **Python · pytest** in the builder and download the built-in example. Run `python -m pytest -q` in the folder where you saved it. No Node installation or server is needed.

## Try your own composer

Use an isolated test page with real sending disabled. The field must be an empty editable textarea or an input of type text, search, url or tel. Read only the message bodies, in order, without usernames or timestamps.

```python
import pytest
from typeworld_ime import SCENARIOS, assert_ime

@pytest.mark.parametrize("case", SCENARIOS)
def test_chat(page, case):
    page.goto("http://localhost:3000/test-chat")
    field = page.locator("textarea")
    field.wait_for()
    messages = page.locator("[data-outgoing-body]")
    assert_ime(field, case, messages.all_text_contents)
```

For asynchronous Playwright, use `await assert_ime_async(field, case, messages.all_text_contents)`. Pass the method itself. TypeWorld reads it before replay, after composition and after a deliberate Enter. If the first check fails, TypeWorld stops before the deliberate keypress.

By default the checks wait 30 ms after each phase. For a delayed UI, pass `settle=` with a function that waits for your own ready signal. Use an async function for the async API. The [asynchronous draft-save example](tests/test_browser.py) uses a local page, a fixture-controlled completion event, and the page's ready signal to catch delayed sends before deliberate Enter. Run it with the checkout setup below using `python -m pytest python/tests/test_browser.py -k async_draft_save`.

## Reuse a case from the builder

Choose **Save JSON** in the [builder](https://zorroson2110.github.io/typeworld-ime/builder/). For a search field, replay the composition without sending a final Enter.

```python
import json
from pathlib import Path
from typeworld_ime import replay_ime

case = json.loads(Path("vi-enter.json").read_text(encoding="utf-8"))
trace = replay_ime(field, case)
assert trace["actual"] == "họp"
```

`replay_ime_async` is the awaitable version. `get_scenario("ja-webkit")` returns a fresh copy you can edit. `IMEError` is an assertion failure with a `.trace` attribute. Traces and downloads include draft text. Use invented examples.

These events are simulated. A real keyboard can produce different events. Rich text editors and native apps need separate tests.

## Develop from the checkout

From the repository root, run `python -m pip install -e "./python[test]"`, then install the browser as above. Run `python -m pytest python/tests` and `python python/check_async.py chromium`. To run only the offline tests use `python -m unittest discover -s python/tests -p test_core.py`.

The repository's MIT license applies to this package.
