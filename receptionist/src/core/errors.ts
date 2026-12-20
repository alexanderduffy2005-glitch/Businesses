export class NotFoundError extends Error {
  constructor(what = 'Not found') { super(what); this.name = 'NotFoundError'; }
}
export class SlotTakenError extends Error {
  constructor() { super('That time has just been taken'); this.name = 'SlotTakenError'; }
}
export type RuleCode = 'min_notice' | 'cancel_notice' | 'outside_hours' | 'max_days_ahead' | 'staff_cannot_do_service';
export class RuleError extends Error {
  constructor(public code: RuleCode) { super(code); this.name = 'RuleError'; }
}
export class ForbiddenError extends Error {
  constructor(what = 'Not allowed') { super(what); this.name = 'ForbiddenError'; }
}
