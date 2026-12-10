export const statuses = [
  "draft",
  "pending",
  "returned",
  "approved",
  "rejected",
];
export const memberRoles = ["employee", "reviewer", "auditor", "admin"];

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function text(value, label, limit, required = true) {
  if (
    typeof value !== "string" ||
    value.trim().length > limit ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
  ) {
    throw new HttpError(422, `${label}格式不正确，最多 ${limit} 字。`);
  }
  const cleaned = value.trim();
  if (required && !cleaned) throw new HttpError(422, `请填写${label}。`);
  return cleaned;
}

export function cents(value) {
  if (
    typeof value !== "string" ||
    !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value)
  ) {
    throw new HttpError(422, "金额应为人民币元，最多两位小数。");
  }
  const [yuan, fraction = ""] = value.split(".");
  return Number(yuan) * 100 + Number(fraction.padEnd(2, "0"));
}

export function date(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value))
    throw new HttpError(422, `请选择${label}。`);
  const instant = new Date(value);
  if (
    !Number.isFinite(instant.getTime()) ||
    instant.toISOString().slice(0, 10) !== value
  )
    throw new HttpError(422, `${label}无效。`);
  return value;
}

export function checks(
  claim,
  policy,
  attachments,
  duplicateInvoice,
  duplicateFile,
  now = new Date(),
) {
  const money = (value) => (value / 100).toFixed(2);
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return [
    {
      rule: "附件完整性",
      level: policy.receipt_required && !attachments ? "block" : "pass",
      note:
        policy.receipt_required && !attachments
          ? "该分类要求至少上传一份票据。"
          : `已上传 ${attachments} 份附件。`,
    },
    {
      rule: "费用日期",
      level: claim.expense_date > today ? "block" : "pass",
      note:
        claim.expense_date > today
          ? "费用日期晚于当前业务日期。"
          : "费用日期有效。",
    },
    {
      rule: "分类限额",
      level:
        policy.limit_cents !== null && claim.amount_cents > policy.limit_cents
          ? "warn"
          : "pass",
      note:
        policy.limit_cents === null
          ? "该分类未设金额上限。"
          : `申报 ¥${money(claim.amount_cents)}，单笔限额 ¥${money(policy.limit_cents)}。`,
    },
    {
      rule: "票据去重",
      level:
        duplicateInvoice || duplicateFile
          ? "warn"
          : claim.invoice_key || attachments
            ? "pass"
            : "info",
      note:
        duplicateInvoice || duplicateFile
          ? "票据编号或附件内容与另一笔已提交记录相同，请人工核对。"
          : claim.invoice_key || attachments
            ? "未发现与已提交记录完全相同的票据编号或附件。"
            : "未填写票据编号或上传附件，无法比对。",
    },
  ];
}
