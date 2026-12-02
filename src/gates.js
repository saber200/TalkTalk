/** Actions that always require asking first, even with full permission. Stage 0 has no tools. */
export const ALWAYS_ASK = Object.freeze(["spend", "send_out", "delete"]);

export function mustAsk(action) {
  return ALWAYS_ASK.includes(action);
}

export function gateSelfCheck() {
  if (!mustAsk("spend") || !mustAsk("send_out") || !mustAsk("delete")) {
    throw new Error("花钱、外发、删除必须永远先问");
  }
  if (mustAsk("read")) throw new Error("读文件不应误入必问");
}
