// Scripts executed inside TalkTalk's embedded Electron <webview> (main frame & all cross-origin iframes via webFrameMain)
// Modeled after Playwright MCP's accessibility-ref snapshot pattern (compact, deterministic, iframe-aware)

export const SNAPSHOT_SCRIPT = `(() => {
  const frameIdx = typeof __TT_FRAME_IDX__ === 'number' ? __TT_FRAME_IDX__ : 0;
  const prefix = frameIdx === 0 ? '' : 'f' + frameIdx + '_';
  const INTERACTIVE = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="textbox"], [contenteditable="true"]';
  const els = Array.from(document.querySelectorAll(INTERACTIVE));
  const refs = [];
  let idx = 1;

  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
    if (r.bottom < -120 || r.top > window.innerHeight + 360) return false;
    return true;
  };

  for (const el of els) {
    if (idx > 90) break;
    if (!isVisible(el)) continue;
    const refId = prefix + 'e' + idx++;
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
    .slice(0, 6000);

  return {
    ok: true,
    frameIndex: frameIdx,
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
      const cands = Array.from(document.querySelectorAll('a, button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="treeitem"], [role="gridcell"], input[type="submit"], input[type="button"]'));
      el = cands.find((c) => {
        const r = c.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        const txt = (c.innerText || c.textContent || c.getAttribute('aria-label') || c.getAttribute('title') || '').toLowerCase();
        return txt.includes(needle);
      });
    }
    if (!el) return { ok: false, error: '未找到目标元素（请先执行 snapshot 获取最新 ref）' };
    el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
    el.focus?.();
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const evtOpts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, view: window };
    el.dispatchEvent(new PointerEvent('pointerdown', evtOpts));
    el.dispatchEvent(new MouseEvent('mousedown', evtOpts));
    el.dispatchEvent(new PointerEvent('pointerup', evtOpts));
    el.dispatchEvent(new MouseEvent('mouseup', evtOpts));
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
    el.scrollIntoView({ behavior: 'instant', block: 'center' });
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
    const isHorizontal = dir === 'left' || dir === 'right';
    const findBestScrollContainer = () => {
      let best = null;
      let bestScore = 0;
      const all = document.querySelectorAll('*');
      for (const el of all) {
        if (el === document.documentElement || el === document.body) continue;
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (r.width < 120 || r.height < 100) continue;
        if (isHorizontal) {
          const canX = (st.overflowX === 'auto' || st.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 12;
          if (!canX) continue;
        } else {
          const canY = (st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 12;
          if (!canY) continue;
        }
        const area = r.width * r.height;
        if (area > bestScore) {
          bestScore = area;
          best = el;
        }
      }
      return best;
    };

    const container = findBestScrollContainer();
    if (container) {
      const beforeTop = container.scrollTop;
      const beforeLeft = container.scrollLeft;
      if (dir === 'top') container.scrollTop = 0;
      else if (dir === 'bottom') container.scrollTop = container.scrollHeight;
      else if (dir === 'up') container.scrollTop = Math.max(0, container.scrollTop - amt);
      else if (dir === 'down') container.scrollTop = Math.min(container.scrollHeight, container.scrollTop + amt);
      else if (dir === 'left') container.scrollLeft = Math.max(0, container.scrollLeft - amt);
      else if (dir === 'right') container.scrollLeft = Math.min(container.scrollWidth, container.scrollLeft + amt);
      container.dispatchEvent(new Event('scroll', { bubbles: true }));
      return {
        ok: true,
        target: container.tagName.toLowerCase() + (container.className ? '.' + String(container.className).trim().split(/\\s+/).slice(0, 2).join('.') : ''),
        moved: container.scrollTop !== beforeTop || container.scrollLeft !== beforeLeft,
        scrollTop: Math.round(container.scrollTop),
        scrollHeight: Math.round(container.scrollHeight),
        scrollLeft: Math.round(container.scrollLeft),
        scrollWidth: Math.round(container.scrollWidth),
        url: location.href,
      };
    }

    const beforeY = window.scrollY;
    const beforeX = window.scrollX;
    if (dir === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
    else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    else if (dir === 'up') window.scrollBy({ top: -amt, behavior: 'instant' });
    else if (dir === 'down') window.scrollBy({ top: amt, behavior: 'instant' });
    else if (dir === 'left') window.scrollBy({ left: -amt, behavior: 'instant' });
    else if (dir === 'right') window.scrollBy({ left: amt, behavior: 'instant' });
    return {
      ok: true,
      target: 'window',
      moved: window.scrollY !== beforeY || window.scrollX !== beforeX,
      scrollTop: Math.round(window.scrollY),
      scrollHeight: Math.round(document.documentElement.scrollHeight),
      scrollLeft: Math.round(window.scrollX),
      scrollWidth: Math.round(document.documentElement.scrollWidth),
      url: location.href,
    };
  })(${JSON.stringify(direction || "down")}, ${Number(amount) || 560})`;
}
