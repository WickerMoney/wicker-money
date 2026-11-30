export { merchantKey, merchantLabel, normalizeMerchant } from './merchantKey.js'
export {
  PERIOD_PRESETS, DEFAULT_PRESET, MAX_PERIOD_DAYS, PeriodError, resolvePeriod,
} from './period.js'
export type { Period, PeriodPreset, PeriodSpec, ResolvedPeriod } from './period.js'
export { compare, leftOverOf, runwayOf, runwayWindowFrom, shortfallOf, sum, RUNWAY_MIN_DAYS } from './figures.js'
export type { Change, Runway, RunwayInput, Shortfall } from './figures.js'
export { foldMerchants, matchAlias } from './merchants.js'
export type { AliasMatchType, MerchantAlias, MerchantGroup, MerchantRow, MerchantVariant } from './merchants.js'
export { suggestMerges, MAX_SUGGESTIONS } from './suggestMerges.js'
export type { MergeReason, MergeSide, MergeSuggestion } from './suggestMerges.js'
export { buildPeriodSummary, categoryLines } from './summary.js'
export type { PartRow, SavedRow } from './summary.js'
export { daysBetween, isCalendarDate, isTimeZone, todayIn } from './dates.js'
export { ACCOUNT_ROLES, CATEGORY_ROLES, ROLE_ACCOUNT_TYPES, defaultAccountRole } from './types.js'
export type {
  AccountRole, AliasesResponse, CategoryLine, CategoryRole, MerchantsResponse, MonthRow, PeriodSummary, Purchase,
  PurchasesResponse, RoleAccount, RoleCategory, RolesResponse, SavedAccount, SavedSection, SinkingFund, SummaryResponse, Totals,
} from './types.js'
export {
  DEFAULT_SHARE_SETTINGS, FIGURE_MODES, SHARE_FIGURES, SHARE_NAME_MAX, SHARE_TOP_N, redactReport, roundMoney, roundStep, shareSourceOf,
} from './share.js'
export type { FigureMode, ShareFigureId, ShareLine, ShareRank, ShareSettings, ShareSource, ShareView } from './share.js'
