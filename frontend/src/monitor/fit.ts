/** Fit the rendered content, including badges, reservations, notices and gaps. */
export function monitorColumns(width: number, count: number) {
  return Math.max(1, Math.min(count, count <= 5 ? count : width < 480 ? 4 : 5));
}
export function fitMonitor(node: HTMLDivElement, allowScroll: boolean) {
  const rows = [
    ...node.querySelectorAll<HTMLElement>(":scope > .monitor-board-row"),
  ];
  if (!rows.length || !node.clientHeight) return;
  node.classList.add("is-fitting");
  node.classList.remove("is-inline");
  node.style.gridTemplateRows = rows.map(() => "max-content").join(" ");
  const css = getComputedStyle(node),
    height =
      node.clientHeight -
      parseFloat(css.paddingTop) -
      parseFloat(css.paddingBottom) -
      parseFloat(css.rowGap) * Math.max(0, rows.length - 1) -
      2;
  const apply = (space: number, font: number) => {
    node.style.setProperty("--fit-space", String(space));
    node.style.setProperty("--fit-font", String(font));
  };
  const measure = () =>
    rows.map((row) => Math.ceil(row.getBoundingClientRect().height));
  const total = (sizes: number[]) => sizes.reduce((sum, n) => sum + n, 0);
  let sizes: number[];
  if (allowScroll) {
    apply(0.45, 1);
    sizes = measure();
  } else {
    apply(1, 1);
    sizes = measure();
    if (total(sizes) > height) {
      apply(0, 1);
      sizes = measure();
      if (total(sizes) <= height) {
        let low = 0,
          high = 1;
        for (let step = 0; step < 4; step++) {
          const middle = (low + high) / 2;
          apply(middle, 1);
          if (total(measure()) <= height) low = middle;
          else high = middle;
        }
        apply(low, 1);
        sizes = measure();
      } else {
        if (
          rows.every(
            (row) =>
              (row.querySelector(".monitor-col")?.getBoundingClientRect()
                .width || 0) >= 180,
          )
        )
          node.classList.add("is-inline");
        sizes = measure();
        let font = 1;
        for (let step = 0; step < 6 && total(sizes) > height; step++) {
          font = Math.max(
            0.18,
            font * Math.min(0.95, height / Math.max(1, total(sizes))) * 0.96,
          );
          apply(0, font);
          sizes = measure();
        }
      }
    }
  }
  const spare = Math.max(0, height - total(sizes)) / rows.length;
  node.style.gridTemplateRows = sizes
    .map((size) => `${size + spare}px`)
    .join(" ");
  node.classList.remove("is-fitting");
}
