export const SPINE = Object.freeze({
  short: "话短",
  concrete: "说具体的事",
  dissent: "不同意就说不同意",
  noPleasing: "不为了讨好改口",
});

export const SPINE_LINES = Object.freeze([
  SPINE.short,
  SPINE.concrete,
  SPINE.dissent,
  SPINE.noPleasing,
]);

export function spineText() {
  return SPINE_LINES.join("、");
}
