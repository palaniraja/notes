const $ = (id) => document.getElementById(id);

export function installNavigation({
  getCurrent,
  isComposing,
  updateTitleBackground,
  refresh,
  create,
  select,
  exclusive,
  error,
}) {
  const revealList = () => {
    document.body.classList.remove("zen", "editing");
    $("zen").setAttribute("aria-pressed", "false");
    updateTitleBackground();
  };

  const focusSearch = () => {
    revealList();
    $("search").focus();
    $("search").select();
  };

  const focusEditor = () => {
    if (!getCurrent()) return;

    document.body.classList.add("editing");
    $("editor").focus();
  };

  document.addEventListener("keydown", (event) => {
    if (
      event.isComposing ||
      isComposing() ||
      document.querySelector("dialog[open]")
    )
      return;

    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      if (event.key.toLowerCase() === "p" && event.shiftKey) {
        event.preventDefault();
        $("pin-note").click();
      } else if (event.key === "/" && !event.shiftKey) {
        event.preventDefault();
        $("shortcuts-dialog").showModal();
      } else if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        focusSearch();
      } else if (event.key === "Enter" && event.shiftKey) {
        if (!window.matchMedia("(min-width: 701px)").matches) return;

        event.preventDefault();
        $("zen").click();
      } else if (event.key === "Enter") {
        event.preventDefault();
        focusEditor();
      }
    } else if (event.key === "Escape" && event.target === $("editor")) {
      event.preventDefault();
      focusSearch();
    }
  });

  let timer;

  $("search").oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => refresh().catch(error), 100);
  };

  $("search").onkeydown = (event) => {
    if (
      event.isComposing ||
      isComposing() ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return;

    if (event.key === "Enter") {
      event.preventDefault();
      exclusive(() => create());
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      clearTimeout(timer);
      revealList();

      refresh()
        .then(() => $("notes").firstElementChild?.focus())
        .catch(error);
    }
  };

  $("notes").onkeydown = (event) => {
    const note = event.target.closest(".note");

    if (
      !note ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      revealList();

      const next =
        event.key === "ArrowDown"
          ? note.nextElementSibling
          : note.previousElementSibling;

      (next || note).focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      exclusive(async () => {
        await select(note.dataset.id);
        focusEditor();
      });
    }
  };
}
