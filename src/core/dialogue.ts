/** A scene is a small, forward-only graph. The text is data, never an expression. */
export const GIFTS = { item: "道具を渡す", gold: "金貨を渡す", heal: "体力を回復", feed: "満腹度を回復" };
export type Gift = { kind: keyof typeof GIFTS; amount: number };
export type Answer = { label: string; next: number; gift?: Gift };
export type Speech = { id: number; text: string; answers: Answer[] };
export type Dialogue = Speech[];
export const MAX_LINES = 32;
export const MAX_ANSWERS = 4;
export const MAX_SCRIPT = 12000;

export function readDialogue(source: string): Dialogue {
  if (source.length > MAX_SCRIPT) throw new Error("会話を12,000文字以内にしてください。");
  const lines: Dialogue = [];
  let line: Speech | undefined;
  const targets = new Map<Answer, number>();
  for (const [i, value] of source.split(/\r?\n/).entries()) {
    const text = value.trim();
    if (!text || text.startsWith("#")) continue;
    const at = (i + 1) + "行目　";
    if (text.startsWith(">")) {
      if (!line) throw new Error(at + "返答の前に「1 セリフ」を書いてください。");
      if (line.answers.length >= MAX_ANSWERS) throw new Error(at + "一度に選べる返答は4つまでです。");
      const [label, next, action, ...extra] = text.slice(1).split("|").map(field => field.trim());
      if (!label || label.length > 40 || !/^[1-9]\d?$/.test(next ?? "") ||
          +next <= line.id || +next > MAX_LINES || extra.length)
        throw new Error(at + "「> 返答 | 次の番号」の順で、返答を40文字以内、番号を今の番号より大きい32以下にしてください。");
      if (line.answers.some(a => a.label === label)) throw new Error(at + "同じ返答があるので、別の言葉にしてください。");
      const answer: Answer = {label, next: +next};
      if (action) {
        const match = /^(item|gold|heal|feed)\s+([1-9]\d{0,3})$/.exec(action);
        if (!match) throw new Error(at + "効果は item 16、gold 50、heal 10、feed 30 のように指定してください。");
        const kind = match[1] as Gift["kind"];
        const amount = +match[2];
        if ((kind === "item" || kind === "feed") && amount > 255) throw new Error(at + "道具番号と満腹度は1〜255で指定してください。");
        answer.gift = { kind, amount };
      }
      line.answers.push(answer);
      targets.set(answer, i + 1);
    } else {
      const match = /^([1-9]\d?)\s+(.+)$/.exec(text);
      if (!match || +match[1] > MAX_LINES || match[2].length > 200)
        throw new Error(at + "「1 セリフ」のように、番号は1〜32、セリフは200文字以内で書いてください。");
      const id = +match[1];
      if (lines.some(node => node.id === id)) throw new Error(at + id + "番が重複しています。");
      line = {id, text: match[2], answers: []};
      lines.push(line);
    }
  }
  if (!lines.some(n => n.id === 1)) throw new Error("最初のセリフを「1 ようこそ。」のように書いてください。");
  const reached = new Set([1]);
  for (const node of lines.sort((a,b) => a.id - b.id)) {
    if (!reached.has(node.id)) throw new Error(node.id + "番に進む返答がありません。分岐をつないでください。");
    for (const answer of node.answers) {
      if (!lines.some(target => target.id === answer.next))
        throw new Error(targets.get(answer) + "行目　次に進む" + answer.next + "番のセリフを書いてください。");
      reached.add(answer.next);
    }
  }
  return lines;
}

/** A separate serializer keeps Calc, the workshop and copy/paste interchangeable. */
export function dialogueText(lines: Dialogue): string {
  return lines.map(line => [line.id + " " + line.text, ...line.answers.map(({label,next,gift}) =>
    "> " + label + " | " + next + (gift ? " | " + gift.kind + " " + gift.amount : ""))].join("\n")).join("\n");
}

export function speakers(area: import("./adventure").JourneyFloor): number[] {
  return [...new Set([area.npc, area.npc2, area.npc3, area.npc4, area.shop, area.assistant]
    .filter((n): n is number => !!n))];
}
