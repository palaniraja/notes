const $ = (id) => document.getElementById(id);

export function installLayout(updateTitleBackground) {
  const handle = $("resize-sidebar");
  const resize = (width) => {
    const maximum = Math.max(230, Math.min(600, window.innerWidth - 307));

    const value = Math.round(Math.max(230, Math.min(maximum, width)));
    document.documentElement.style.setProperty("--sidebar-width", `${value}px`);
    handle.setAttribute("aria-valuenow", value);
    handle.setAttribute("aria-valuemax", maximum);
    return value;
  };

  let width = 320;
  try {
    width = Number(localStorage.getItem("sticky-sidebar-width")) || width;
  } catch {}

  resize(width);

  const remember = () => {
    try {
      localStorage.setItem(
        "sticky-sidebar-width",
        handle.getAttribute("aria-valuenow"),
      );
    } catch {}
  };

  handle.onpointerdown = (event) => {
    if (event.button !== 0) return;
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add("resizing");
    resize(event.clientX - $("sidebar").getBoundingClientRect().left);
  };

  handle.onpointermove = (event) => {
    if (handle.hasPointerCapture(event.pointerId))
      resize(event.clientX - $("sidebar").getBoundingClientRect().left);
  };

  const stop = () => {
    document.body.classList.remove("resizing");
    remember();
  };

  handle.onpointerup = stop;
  handle.onlostpointercapture = stop;

  handle.onkeydown = (event) => {
    const current = Number(handle.getAttribute("aria-valuenow"));
    const values = {
      ArrowLeft: current - 20,
      ArrowRight: current + 20,
      Home: 230,
      End: 600,
    };

    if (!(event.key in values)) return;
    event.preventDefault();
    resize(values[event.key]);
    remember();
  };

  window.addEventListener("resize", () =>
    resize(Number(handle.getAttribute("aria-valuenow"))),
  );

  $("zen").onclick = () => {
    const enabled = document.body.classList.toggle("zen");
    $("zen").setAttribute("aria-pressed", String(enabled));
    updateTitleBackground();
  };
}
