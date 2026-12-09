export function installTitleBackground(editor) {
  const measure = document.createElement("div");
  measure.className = "title-measure";
  measure.setAttribute("aria-hidden", "true");
  document.body.append(measure);
  let frame;

  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!editor.clientWidth) return;
      const style = getComputedStyle(editor);
      for (const property of [
        "font",
        "letterSpacing",
        "wordSpacing",
        "lineHeight",
        "tabSize",
        "textIndent",
        "textTransform",
        "wordBreak",
        "overflowWrap",
      ])
        measure.style[property] = style[property];
      const horizontalPadding =
        parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      measure.style.width = `${editor.clientWidth - horizontalPadding}px`;
      measure.textContent = editor.value.split("\n", 1)[0] || "\u200b";
      const height = measure.getBoundingClientRect().height;
      editor.style.setProperty(
        "--title-height",
        `${editor.disabled ? 0 : height + parseFloat(style.paddingTop)}px`,
      );
      editor.style.setProperty("--title-top", `${-editor.scrollTop}px`);
    });
  };

  editor.addEventListener("input", update);
  editor.addEventListener("scroll", update, { passive: true });
  new ResizeObserver(update).observe(editor);
  document.fonts.ready.then(update);
  update();
  return update;
}
