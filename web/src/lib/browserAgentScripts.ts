// Scripts executed inside TalkTalk's embedded Electron <webview>
// Modeled after Playwright MCP's accessibility-ref snapshot pattern (compact & deterministic)

export const SNAPSHOT_SCRIPT = `(() => {
  const INTERACTIVE = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="textbox"], [contenteditable="true"]';
  const els = Array.from(document.querySelectorAll(INTERACTIVE));
  const refs = [];
  let idx = 1;

  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
    if (r.bottom < -120 || r.top > window.innerHeight + 300) return false;
    return true;
  };

  for (const el of els) {
    if (idx > 90) break;
    if (!isVisible(el)) continue;
    const refId = 'e' + idx++;
    el.setAttribute('data-tt-ref', refId);
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag);
    const label = (
      el.getAttribute('aria-label') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('title') ||
      (el.innerText || el.textContent || '')
    ).replace(/\\s+/g, ' ').trim().slice(0, 64);
    const val = (tag === 'input' || tag === 'textarea') && el.type !== 'password'
      ? String(el.value || '').slice(0, 48)
      : '';
    const href = tag === 'a' ? String(el.getAttribute('href') || '').slice(0, 80) : '';
    refs.push({
      ref: refId,
      role,
      label: label || (el.type ? el.type : ''),
      ...(val ? { value: val } : {}),
      ...(href && !href.startsWith('javascript:') ? { href } : {}),
    });
  }

  const bodyText = (document.body?.innerText || '')
    .replace(/[ \\t]+/g, ' ')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim()
    .slice(0, 4500);

  return {
    ok: true,
    url: location.href,
    title: document.title || '',
    elements: refs,
    text: bodyText,
  };
})()`;

export function buildClickScript(ref?: string, text?: string): string {
  return `((ref, text) => {
    let el = null;
    if (ref) {
      el = document.querySelector('[data-tt-ref="' + CSS.escape(ref) + '"]');
    }
    if (!el && text) {
      const needle = text.toLowerCase();
      const cands = Array.from(document.querySelectorAll('a, button, [role="button"], [role="link"], [role="tab"], input[type="submit"], input[type="button"]'));
      el = cands.find((c) => (c.innerText || c.textContent || c.getAttribute('aria-label') || '').toLowerCase().includes(needle));
    }
    if (!el) return { ok: false, error: '未找到目标元素（请先执行 snapshot 获取最新 ref）' };
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus?.();
    el.click();
    return {
      ok: true,
      clicked: ref || text,
      label: (el.innerText || el.textContent || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
      url: location.href,
    };
  })(${JSON.stringify(ref || "")}, ${JSON.stringify(text || "")})`;
}

export function buildTypeScript(ref: string, text: string, submit = false): string {
  return `((ref, text, submit) => {
    const el = document.querySelector('[data-tt-ref="' + CSS.escape(ref) + '"]');
    if (!el) return { ok: false, error: '未找到输入框 ref=' + ref };
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus();
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable) {
      el.textContent = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (submit) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      if (el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
    }
    return { ok: true, ref, typedLength: text.length, submitted: Boolean(submit), url: location.href };
  })(${JSON.stringify(ref)}, ${JSON.stringify(text)}, ${JSON.stringify(Boolean(submit))})`;
}

export function buildScrollScript(direction: string, amount = 560): string {
  return `((dir, amt) => {
    if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
    else if (dir === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    else if (dir === 'up') window.scrollBy({ top: -amt, behavior: 'smooth' });
    else window.scrollBy({ top: amt, behavior: 'smooth' });
    return { ok: true, scrollY: Math.round(window.scrollY), scrollHeight: document.body.scrollHeight, url: location.href };
  })(${JSON.stringify(direction || "down")}, ${Number(amount) || 560})`;
}
