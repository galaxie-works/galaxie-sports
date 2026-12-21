export * from './schema/index.js';
export {
  createDb,
  closeDb,
  pingDb,
  resolveDbTimeouts,
  resolveParallelWorkers,
  sessionParams,
  DB_PARALLEL_WORKERS,
  DB_POOL_MAX,
  DB_TIMEOUTS,
  type Database,
  type CreateDbOptions,
  type DbProfile,
  type DbTimeouts,
} from './client.js';
export { runMigrations, migrationsFolder } from './migrate.js';
export { journalProblems, type Journal, type JournalEntry } from './journal.js';
export { devDatabaseHost, DEV_DATABASE_PORT, devDatabaseWarning, isDevDatabaseUrl } from './dev-database.js';
export {
  APP_SCHEMAS,
  DEMO_AUTH_SCHEMA,
  PRIVATE_TABLES,
  PRIVATE_UPDATE_COLUMNS,
  HISTORY_TABLES,
  HISTORY_UPDATE_COLUMNS,
  privateTablePrivileges,
  ROLE_CONNECTION_LIMITS,
  ROLE_STATEMENT_TIMEOUT_MS,
  ROLE_WORK_MEM,
  ROLE_GRANTS,
  ROLE_SERVICES,
  ROLE_URL_ENV,
  applyRoles,
  roleName,
  rolePasswordsFromEnv,
  type ApplyRolesOptions,
  type ApplyRolesResult,
  type RoleGrants,
  type RoleService,
} from './roles.js';
export {
  jobLockContender,
  tryJobLock,
  type JobLock,
  type JobLockContender,
  type JobLockContenderOptions,
  type JobLockOptions,
} from './job-lock.js';
export { loadTitleRecords, titleCoverage, type TitleQuery, type TitleRecord } from './titles.js';
export {
  publishChange,
  tagsForChange,
  CHANGE_FEED_CHANNEL,
  WEBHOOK_EVENT_ENTITY,
  type ChangeInput,
  type ChangeTagSource,
} from './change-feed.js';
export { GapCursor, GAP_MAX_SEEN, GAP_TIMEOUT_MS, type AbandonedGap } from './gap-cursor.js';
export {
  readEventContext,
  EVENT_CONTEXT_KINDS,
  type EventContextKind,
  type EventContextRow,
  type EventContextSource,
  type EventContextContentBase,
} from './event-context.js';
export { lockEventContext } from './event-context-lock.js';
export {
  AUTO_CHANNEL_RULE_BY,
  clearRelatedChannelRefusals,
  promoteRefusedChannels,
  listRelatedChannels,
  setRelatedChannelRule,
  type ListRelatedChannelsOptions,
  type RelatedChannelSummary,
  type SetRelatedChannelRuleInput,
  readPlaybackBlocks,
  readRelatedContent,
  recordPlaybackBlock,
  RELATED_CHANNEL_BLOCK_THRESHOLD,
  relatedContentTag,
  RELATED_CONTENT_TOPIC,
  type PlaybackBlockIndex,
  type PlaybackBlockInput,
  type PlaybackBlockResult,
  type PlaybackRemoval,
  type ReadRelatedOptions,
  type RelatedContentPage,
  type RelatedContentRow,
} from './related-content.js';
export {
  claimJobRequests,
  finishJobRequest,
  readRuntimeOverrides,
  readRuntimeSettingState,
  reportRuntimeEnv,
  saveRuntimeCheck,
  touchRuntimeEnv,
  writeRuntimeSetting,
  mergeJobRunStats,
  JOB_REQUEST_TTL_MS,
  type ClaimedJobRequest,
  type RuntimeSettingState,
  type RuntimeEnvRow,
  type RuntimeSettingWrite,
} from './runtime-settings.js';
export {
  listKeyEvents,
  recordKeyEvent,
  type KeyEvent,
  type KeyEventAction,
  type KeyEventInput,
} from './key-events.js';
export {
  listWidgets,
  getWidget,
  saveWidget,
  archiveWidget,
  createPublishableKey,
  listPublishableKeys,
  revokePublishableKey,
  setPublishableKeyLocale,
  verifyPublishableKey,
  touchPublishableKey,
  listActivePublishableOrigins,
  generatePublishableKey,
  hashPublishableKey,
  isPublishableKey,
  isAppAllowed,
  isOriginAllowed,
  MAX_APPS_PER_KEY,
  normalizeAppId,
  isLoopbackOrigin,
  normalizeAllowedOrigin,
  originsOutsideEnv,
  publishableKeyEnv,
  isWidgetKind,
  MAX_PUBLISHABLE_KEYS_PER_TENANT,
  PUBLISHABLE_KEY_PREFIX,
  PUBLISHABLE_TEST_KEY_PREFIX,
  PublishableKeyLimitError,
  WIDGET_KIND_MODULES,
  MAX_WIDGET_THEMES_PER_TENANT,
  BrandThemeLimitError,
  BrandThemeNameTakenError,
  BrandThemeNotFoundError,
  applyThemeOverrides,
  listWidgetThemes,
  getWidgetTheme,
  saveWidgetTheme,
  deleteWidgetTheme,
  type WidgetBrandTheme,
  type WidgetBrandThemeSummary,
  type SaveWidgetThemeInput,
  type SaveWidgetThemeResult,
  type PublishableKeyEnv,
  type Widget,
  type SaveWidgetInput,
  type CreatePublishableKeyInput,
  type PublishableKeySummary,
  type VerifiedPublishableKey,
} from './widgets.js';
export {
  listPlatforms,
  getPlatformLineup,
  availabilityForChannels,
  upsertLineupDraft,
  setLineupReviewStatus,
  dismissLineupChange,
  createLineupReviewRequest,
  listLineupReviewRequests,
  resolveLineupReviewRequest,
  setTenantOperator,
  getTenantOperator,
  findOperatorTenantsByEmail,
  lineupTargetPlatformId,
  lineupSlug,
  platformSlug,
  lineupTargetId,
  parseLineupTarget,
  reviewStatusesFor,
  normalizeSources,
  mergeSources,
  sanitizeProposal,
  normalizeEmailDomains,
  normalizeOfficialDomains,
  addonSlug,
  proposeLineupChange,
  setPlatformPlanPages,
  recordPlanPagesExtraction,
  touchPlatformLineup,
  getLineupPage,
  saveLineupPage,
  LineupError,
  OPERATOR_SOURCE_NOTE,
  MAX_LINEUP_SOURCES,
  MANUAL_SOURCE_NOTE,
  MANUAL_REMOVABLE_TYPES,
  proposeManualLineupEdit,
  createManualLineupItem,
  setCustomLogo,
  revertCustomLogo,
  listLogoUploads,
  panelLogoSourceUrl,
  type ManualLineupEditInput,
  type ManualLineupItemInput,
  type StoredLogoFile,
  type LogoTargetRef,
  type LogoUploadRow,
  type LineupPlatform,
  type LineupPlan,
  type LineupPlanChannel,
  type LineupPlanService,
  type LineupAddon,
  type LineupAddonDraft,
  type LineupPage,
  type SaveLineupPageInput,
  type LineupReviewRequest,
  type LineupTarget,
  type LineupMinReview,
  type LineupReadOptions,
  type LineupSourceInput,
  type LineupChannelDraft,
  type LineupServiceDraft,
  type LineupPlanDraft,
  type LineupDraftInput,
  type LineupChange,
  type LineupUpsertResult,
  type LineupProposal,
  type ChannelAvailability,
  type ChannelAvailabilityPlan,
  type AvailabilityOptions,
  type PlatformLineup,
  type TenantOperator,
  type LineupErrorCode,
  type CreateLineupReviewRequestInput,
  type ResolveLineupReviewRequestInput,
} from './lineups.js';
export {
  confirmChannelList,
  deleteChannelList,
  getChannelList,
  getConfirmedChannelList,
  listChannelListsForAi,
  saveChannelList,
  saveChannelListAi,
  setChannelListOverrides,
  type SaveChannelListInput,
  type TenantChannelList,
} from './channel-lists.js';
export {
  generateWebhookSecret,
  WEBHOOK_KEK_ENV,
  WEBHOOK_REJECT_PLAINTEXT_ENV,
  WebhookSecretBox,
  WebhookSecretError,
} from './webhook-secret-box.js';
export * from './webhooks-admin.js';
export { publishWebhookEvent, webhookReactivation, type WebhookEventInput } from './webhooks.js';
export {
  creditPoints,
  readLedger,
  readWallets,
  levelForPoints,
  peakPoints,
  type FanLevel,
  revertPoints,
  type FanCreditReason,
  type FanLedgerEntry,
  type FanWalletKey,
  type FanWalletResult,
  type FanWalletView,
} from './fan-wallet.js';
export * from './presence.js';
export * from './game.js';
export * from './game-predictions.js';
export * from './game-pickem.js';
export * from './game-achievements.js';
export * from './game-card-art.js';
export * from './game-cosmetics.js';
export * from './game-fraud.js';
export * from './game-campaigns.js';
export * from './sponsors.js';
export * from './chat-room-stats.js';
export * from './chat-sponsorship.js';
export * from './moderation-queue.js';
export * from './moderation-health.js';
export {
  listTenantAccessErrors,
  listTenantSecretKeyStates,
  listTenantUsageByRoute,
  listTenantWebhookFailures,
  sumTenantAccessErrors,
  type TenantAccessError,
  type TenantAccessErrorSum,
  type TenantSecretKeyState,
  type TenantWebhookFailure,
} from './access-errors.js';
export { fanAvatarPublic, fanAvatarPublicUrl } from './fan-avatar-public.js';
export * from './shop.js';
export * from './community.js';
export * from './community-feed.js';
export * from './community-games.js';
export * from './tenant-notifications.js';
export * from './usage-readings.js';
export * from './community-bracket.js';
export * from './community-app.js';
export * from './community-polls.js';
export * from './community-trivia.js';
export * from './community-trivia-facts.js';
export * from './chat-visibility.js';
export * from './chat-highlight.js';
export * from './community-post-photo.js';
export * from './community-staff.js';

// Screens (docs/17): rascunho, publicação por versão e o que está no ar
export {
  archiveScreen,
  createScreen,
  getPublishedScreen,
  getScreen,
  getScreenVersion,
  listScreens,
  listScreenVersions,
  MAX_SCREENS_PER_TENANT,
  publishScreen,
  restoreScreenVersion,
  saveScreenDraft,
  ScreenLimitError,
  ScreenNotFoundError,
  ScreenRevisionConflictError,
  ScreenVersionNotFoundError,
  type CreateScreenInput,
  type SaveScreenDraftInput,
  type Screen,
  type ScreenVersion,
} from './screens.js';
