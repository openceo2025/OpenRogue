import { formatWorkbookIssue, type WorkbookIssue } from "../core/workbook/resolve";
import { escapeHtml as h } from "./html";

/** The validator retains the exact technical diagnostic. Give players a repair path beside it. */
export function repairHint({ message, suggestion, sheet }: WorkbookIssue): string {
  if (/[ぁ-んァ-ン]/.test(message) && !sheet) return message + (suggestion ?? "");
  if (/whole override workbook|spreadsheet|file is larger|parse error/i.test(message))
    return "上書きファイルを読み込めません。作業用のコピーを開き、フラットXML ODF表計算ドキュメント（.fods）で保存し直してください。";
  if (/header|column name/i.test(message)) return "1行目の見出しを初期ワークブックの同じシートに合わせてください。";
  if (/duplicate|more than once|defined twice/i.test(message))
    return "同じ名前や番号の定義が重複していないか確認してください。";
  const range = message.match(/(?:from|between) (\d+) (?:to|and) (\d+)/);
  if (range) return range[1] + "〜" + range[2] + "の範囲で整数を入力してください。";
  if (/program|block|trigger|invoke|unlock/i.test(message))
    return "効果ブロックの条件・対象・動作・値・確率を確認してください。工房で同じ番号を開くと、有効な選択肢を確認できます。";
  if (/sourceNo|\{enemy\}/i.test(message)) return "sourceNo に参照する魔物の番号を入力してください。";
  if (/pass|special offer|stock/i.test(message))
    return "店の限定品と提示品は両方指定します。通常品と限定品は合わせて8品以内にしてください。";
  if (/promotion|higher form|promoteAt/i.test(message))
    return "次の人物は1段階上の冒険者を選び、バッグの大きさを保ってください。最終形態では next と promoteAt を空にします。";
  if (/reach|unplayable|goal tile|exit/i.test(message))
    return "出発点から出口まで通れる床をつないでください。地形の通行設定とシナリオの出口番号も確認しましょう。";
  if (/missing|does not exist|existing record/i.test(message) && /number|record/i.test(message))
    return "参照先の番号を王国図鑑で調べ、同じ種類の有効な番号を入れてください。";
  if (sheet === "music") return "テンポは50〜220です。3つのパートを同じ長さにそろえ、少なくとも1音置いてください。";
  if (sheet === "sounds") return "波形と周波数、長さを確認してください。周波数は40〜4000 Hz、長さは20〜1200ミリ秒です。";
  if (sheet === "floors") return "対象シナリオの全階を1階から連番で指定し、地図・人物・敵・道具の参照先を確認してください。";
  if (sheet?.includes("-art") || sheet === "palette" || /drawing|pixel|palette/i.test(message))
    return "原画の番号、コマの大きさとパレットの文字を初期データと見比べてください。";
  return "詳細を開き、初期データの同じ部分と見比べてください。上書きファイルを直した後にゲームを再読み込みできます。";
}

export function problemHtml(label: string, issue: WorkbookIssue) {
  const location = [issue.workbook, issue.sheet && issue.sheet + (issue.cell ? "!" + issue.cell : "")]
    .filter(Boolean)
    .join(" › ");
  return `<li><strong>${h(label)}</strong>　<code>${h(location)}</code>
    <p>${h(repairHint(issue))}</p><details><summary>診断の詳細</summary>${h(formatWorkbookIssue(issue))}</details></li>`;
}
