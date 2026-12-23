import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { assertIME, scenarios } from 'typeworld-ime';
const require = createRequire(import.meta.url);
const engine = process.env.ENGINE || 'chromium';
const browser = await require('playwright')[engine].launch(
  process.env.CHANNEL ? { channel: process.env.CHANNEL } : {});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setContent(`<textarea></textarea><ol></ol>
    <script>
    const field = document.querySelector('textarea');
    field.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      const message = document.createElement('li');
      message.textContent = field.value;
      document.querySelector('ol').append(message);
      field.value = '';
    });
    </script>`);
  const field = page.locator('textarea');
  const read = () => page.locator('li').allTextContents();
  for (const item of scenarios) await assertIME(field, item.id, read);
  assert.equal((await read()).length, scenarios.length);
  // A guard that only checks code 229 misses a composing Enter with code 13.
  const composingEnter = {
    id: 'composing-enter', updates: ['ho', 'họ', 'họp'], expected: 'họp',
    confirm: 'during', confirmKeyCode: 13
  };
  const trace = await assertIME(field, composingEnter, read);
  const down = trace.events.find(event => event.type === 'keydown');
  assert.equal(down.code, 13);
  assert.equal(down.composing, true);
  assert.equal(down.prevented, false);

  await page.setContent(`<textarea></textarea><ol></ol><script>
    document.querySelector('textarea').onkeydown = e => {
      if (e.key === 'Enter' && e.keyCode !== 229) {
        document.querySelector('ol').append(document.createElement('li'));
      }
    };
  </script>`);
  await assert.rejects(assertIME(field, composingEnter, read), /before deliberate/);
  // Simulate a tag picker whose first tag was saved earlier. In ja-webkit the
  // confirming Enter follows compositionend: isComposing is false, keyCode is 229.
  const tagInput = page.getByLabel('Add a tag');
  const readTags = () => page.getByRole('listitem').allTextContents();
  async function mountTagPicker(check229) {
    await page.setContent('<input aria-label="Add a tag"><ul><li>existing tag</li></ul>');
    await tagInput.evaluate((input, guard229) => {
      input.onkeydown = event => {
        if (event.key !== 'Enter' || event.isComposing || (guard229 && event.keyCode === 229)) return;
        event.preventDefault();
        const tag = document.createElement('li');
        tag.textContent = input.value;
        document.querySelector('ul').append(tag);
        input.value = '';
      };
    }, check229);
  }

  await mountTagPicker(false);
  await assert.rejects(assertIME(tagInput, 'ja-webkit', readTags),
    /Message history changed before deliberate Enter/);
  assert.deepEqual(await readTags(), ['existing tag', '日本']);

  await mountTagPicker(true);
  await assertIME(tagInput, 'ja-webkit', readTags);
  assert.deepEqual(await readTags(), ['existing tag', '日本']);
  assert.equal(await tagInput.inputValue(), '');

  // Escape can cancel an IME candidate without dismissing the whole dialog.
  // The keyboard events here are synthetic; they do not drive a native IME.
  const dialog = page.locator('dialog');
  const dialogInput = page.getByLabel('Edit text');
  async function mountDialog(guardComposition) {
    await page.setContent(`
      <dialog aria-label="Edit"><input aria-label="Edit text" value="日本"></dialog>
    `);
    await dialog.evaluate((element, guard) => {
      element.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (guard && (event.isComposing || event.keyCode === 229)) return;
        event.preventDefault();
        element.close();
      });
      element.showModal();
    }, guardComposition);
    await dialogInput.focus();
  }

  async function cancelCandidate() {
    await dialogInput.dispatchEvent('compositionstart', { data: '' });
    await dialogInput.dispatchEvent('keydown', {
      key: 'Escape', code: 'Escape', isComposing: true,
      bubbles: true, cancelable: true
    });
    await dialogInput.dispatchEvent('compositionend', { data: '' });
  }

  await mountDialog(false);
  await dialogInput.dispatchEvent('compositionstart', { data: '' });
  await dialogInput.dispatchEvent('keydown', {
    key: 'Escape', code: 'Escape', isComposing: true,
    bubbles: true, cancelable: true
  });
  // Broken control: the composition-cancel key closes the dialog.
  assert.equal(await dialog.isVisible(), false);

  await mountDialog(true);
  await cancelCandidate();
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await dialogInput.inputValue(), '日本');
  assert.equal(await dialogInput.evaluate(input => document.activeElement === input), true);
  // A subsequent plain Escape still dismisses the modal.
  await dialogInput.press('Escape');
  assert.equal(await dialog.isVisible(), false);

  // Composing ArrowDown belongs to the IME, not the command palette.
  // The synthetic events only test the app's handler, not a native candidate window.
  const paletteInput = page.getByRole('combobox', { name: 'Search commands' });
  const highlighted = () => page.locator('[role=option][aria-selected=true]').allTextContents();
  async function mountPalette(guardComposition) {
    await page.setContent(`
      <input role="combobox" aria-label="Search commands" aria-controls="commands"
        aria-expanded="true" aria-activedescendant="first">
      <ul id="commands" role="listbox">
        <li id="first" role="option" aria-selected="true">First command</li>
        <li id="second" role="option" aria-selected="false">Second command</li>
      </ul>
    `);
    await paletteInput.evaluate((input, guard) => {
      const options = [...document.querySelectorAll('[role=option]')];
      let selected = 0;
      input.addEventListener('keydown', event => {
        if (event.key !== 'ArrowDown') return;
        if (guard && (event.isComposing || event.keyCode === 229)) return;
        event.preventDefault();
        options[selected].setAttribute('aria-selected', 'false');
        selected = (selected + 1) % options.length;
        options[selected].setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', options[selected].id);
      });
    }, guardComposition);
    await paletteInput.focus();
  }

  const arrowDown = isComposing => paletteInput.evaluate((input, composing) => {
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown', code: 'ArrowDown', isComposing: composing,
      bubbles: true, cancelable: true
    });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  }, isComposing);

  await mountPalette(false);
  assert.deepEqual(await highlighted(), ['First command']);
  await paletteInput.dispatchEvent('compositionstart', { data: '' });
  // Broken control: the palette consumes the IME's navigation key.
  assert.equal(await arrowDown(true), true);
  assert.deepEqual(await highlighted(), ['Second command']);

  await mountPalette(true);
  assert.deepEqual(await highlighted(), ['First command']);
  await paletteInput.dispatchEvent('compositionstart', { data: '' });
  assert.equal(await arrowDown(true), false, 'Composing ArrowDown must not be prevented');
  assert.deepEqual(await highlighted(), ['First command']);
  assert.equal(await paletteInput.getAttribute('aria-activedescendant'), 'first');
  assert.equal(await paletteInput.evaluate(input => document.activeElement === input), true);
  await paletteInput.dispatchEvent('compositionend', { data: '' });
  // The first plain ArrowDown moves the highlight once and leaves focus in the field.
  assert.equal(await arrowDown(false), true);
  assert.deepEqual(await highlighted(), ['Second command']);
  assert.equal(await paletteInput.getAttribute('aria-activedescendant'), 'second');
  assert.equal(await paletteInput.evaluate(input => document.activeElement === input), true);

  // React is a test-only dependency. Pinning 18.3.1 keeps this controlled-field
  // regression reproducible without adding React to the published runtime.
  async function mountReactField(guardComposition) {
    await page.goto('about:blank');
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ path: join(dirname(require.resolve('react')), 'umd/react.development.js') });
    await page.addScriptTag({
      path: join(dirname(require.resolve('react-dom')), 'umd/react-dom.development.js')
    });
    await page.evaluate(guard => {
      const { createElement, useState } = React;
      function ControlledComposer() {
        const [draft, setDraft] = useState('');
        const [messages, setMessages] = useState([]);
        function onKeyDown(event) {
          if (event.key !== 'Enter' || (guard &&
              (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229))) return;
          event.preventDefault();
          setMessages(items => [...items, draft]);
          setDraft('');
        }
        return createElement('main', null,
          createElement('textarea', {
            'aria-label': 'Draft', value: draft,
            onChange: event => setDraft(event.target.value), onKeyDown
          }),
          createElement('output', { 'data-draft': true }, draft),
          createElement('ol', null,
            messages.map((message, index) => createElement('li', { key: index }, message))));
      }
      ReactDOM.createRoot(document.querySelector('#root')).render(createElement(ControlledComposer));
    }, guardComposition);
    await page.getByLabel('Draft').waitFor();
  }

  await mountReactField(false);
  await assert.rejects(
    assertIME(page.getByLabel('Draft'), 'ja-webkit', () => page.locator('li').allTextContents()),
    /before deliberate/);

  await mountReactField(true);
  const controlled = page.getByLabel('Draft');
  const controlledMessages = async () => {
    assert.equal(await page.locator('[data-draft]').textContent(), await controlled.inputValue());
    return page.locator('li').allTextContents();
  };
  const cases = scenarios.filter(item => item.lang === 'ja' || item.lang === 'vi');
  for (const item of cases) {
    await assertIME(controlled, item.id, controlledMessages);
    assert.equal(await controlled.inputValue(), '');
  }
  assert.deepEqual(await controlledMessages(), cases.map(item => item.expected));

  await page.goto(new URL('../dist/index.html', import.meta.url).href);
  const result = page.locator('#result h2');
  assert.equal(await result.textContent(), 'Sent too soon.');
  await page.selectOption('#handler', 'safe');
  await page.click('#all');
  assert.equal(await result.textContent(), '6 of 6 passed');
  await page.selectOption('#handler', 'blocked');
  assert.equal(await result.textContent(), 'Enter was blocked.');
  await page.selectOption('#handler', 'double');
  assert.equal(await result.textContent(), 'The text changed.');
  await page.click('#capture');
  await page.fill('#live', 'private-sample');
  const downloaded = page.waitForEvent('download');
  await page.click('#download');
  const data = await readFile(await (await downloaded).path(), 'utf8');
  assert.equal(data.includes('private-sample'), false);
  assert.ok(JSON.parse(data).events.length);
  await page.click('#clear');
  assert.equal(await page.inputValue('#live'), '');
  await page.click('#lab');
  await page.setViewportSize({ width: 375, height: 810 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log(engine, 'passed library, failure detection, demo, privacy and mobile checks.');
} finally {
  await browser.close();
}
