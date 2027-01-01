export type AppRole = 'admin' | 'lead_updater';

export type RawPostStatus = 'New' | 'Qualified' | 'Not a lead';

export type RawPostSection =
  | 'All Posts'
  | 'Initial Leads'
  | 'Duplicate'
  | 'Wrong Posts'
  | 'Number Not Found';

export const RAW_POST_SECTIONS: RawPostSection[] = [
  'All Posts',
  'Initial Leads',
  'Duplicate',
  'Wrong Posts',
  'Number Not Found',
];

export const RAW_POST_STATUSES: RawPostStatus[] = ['New', 'Qualified', 'Not a lead'];

export type DuplicateMatchType = 'post_id' | 'canonical_link' | 'details_all_four';

export type PhoneLookupStatus = 'idle' | 'found' | 'not_found' | 'error';

export interface RawPostWirelessPhone {
  number: string;
  e164: string;
  type: string;
  carrier: string;
  lastReported: string | null;
  isPrimary: boolean;
  isInactive: boolean;
}

export interface RawPostPhoneCandidate {
  personId: string;
  fullName: string;
  age: number | null;
  livesIn: string;
  currentAddress?: string | null;
  profileUrl: string | null;
  matchConfidence: number | null;
  mostLikely: boolean;
  phones: RawPostWirelessPhone[];
}

export type EnrichmentStatus =
  | 'not_applicable'
  | 'pending'
  | 'completed'
  | 'missing_post'
  | 'failed'
  | 'skipped';

export interface RawPostProfilePhone {
  number: string;
  e164: string;
  count: number;
  sources: string[];
}

export interface RawPostHistoricalArea {
  area: string;
  neighborhoodName: string;
  count: number;
  lastSeenText: string;
}

export interface DuplicateSnapshot {
  id: number;
  name: string;
  account: string;
  area: string;
  account_area?: string;
  posted_at: string | null;
  captured_at: string;
  post_text: string;
  section: RawPostSection | string;
  status: RawPostStatus | string;
  post_link: string;
}

export type LeadStatus =
  | 'New to Contact'
  | 'Sent'
  | 'No response back'
  | 'Interested'
  | 'Not Interested'
  | 'Irrelevant'
  | 'Need Follow Up'
  | 'Wrong Number'
  | 'Duplicate';

export const LEAD_STATUSES: LeadStatus[] = [
  'New to Contact',
  'Sent',
  'No response back',
  'Interested',
  'Not Interested',
  'Irrelevant',
  'Need Follow Up',
  'Wrong Number',
  'Duplicate',
];

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TeamUser extends Profile {
  role: AppRole;
}

export interface RawPost {
  id: number;
  name: string;
  area: string;
  post_text: string;
  post_link: string;
  post_images: string[];
  canonical_post_id: string | null;
  canonical_post_link: string | null;
  status: RawPostStatus;
  section: RawPostSection;
  posted_at: string | null;
  captured_at: string;
  included_keyword: string;
  account: string;
  account_area: string;
  ai_classified_at: string | null;
  duplicate_detected: boolean;
  duplicate_match_type: DuplicateMatchType | null;
  duplicate_reason: string | null;
  duplicate_key?: string | null;
  duplicate_of_post_id: number | null;
  duplicate_snapshot?: DuplicateSnapshot | null;
  section_changed_by: string | null;
  section_changed_by_name: string | null;
  section_changed_at: string | null;
  previous_section: string | null;
  phone_lookup_status: PhoneLookupStatus;
  phone_lookup_results: RawPostPhoneCandidate[];
  phone_lookup_at: string | null;
  phone_lookup_error: string | null;
  mm_run_id: string | null;
  neighborhood_name: string | null;
  author_profile_url: string | null;
  enrichment_status: EnrichmentStatus;
  enrichment_error: string | null;
  enriched_at: string | null;
  profile_phone_numbers: RawPostProfilePhone[];
  historical_areas: RawPostHistoricalArea[];
  profile_posts_scanned: number;
  created_at: string;
  updated_at: string;
}

export interface RawPostSectionHistory {
  id: number;
  post_id: number;
  from_section: string | null;
  to_section: string;
  changed_by: string | null;
  changed_by_name: string;
  source: 'user' | 'system' | 'ingest';
  reason: string | null;
  created_at: string;
}

export interface DuplicateOriginalDetails {
  original: RawPost | null;
  linked_lead: {
    id: number;
    cust_name: string;
    lead_status: LeadStatus;
    created_at: string;
  } | null;
}

export interface RawPostSummary {
  total: number;
  captured_today: number;
  pending_ai?: number;
  sections: Record<RawPostSection, number>;
  capture_days?: Array<{ date: string; count: number }>;
}

export interface InitialLead {
  id: number;
  raw_post_id: number | null;
  cust_name: string;
  phone_number: string;
  extra_phones: string[];
  phone_active: boolean | null;
  phone_confidence: string;
  phone_checked_at: string | null;
  area: string;
  service: string;
  lead_status: LeadStatus;
  first_message: string;
  post_text: string;
  job_context: string;
  raw_posts?: { post_images: string[] } | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeadStatusHistory {
  id: number;
  lead_id: number;
  changed_by: string | null;
  changed_by_name: string;
  from_status: string | null;
  to_status: string;
  changed_at: string;
}

export interface Technician {
  id: number;
  tech_name: string;
  business_name: string;
  business_link: string | null;
  phone_number: string;
  area: string;
  service: string;
  chat_link: string;
  remarks: string;
  remarks_updated_by: string | null;
  remarks_updated_by_name: string;
  remarks_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SettingsRow {
  id: number;
  ai_system_prompt: string;
  included_services: string[];
  included_keywords: string[];
  ai_model: string;
  ai_auto_enabled: boolean;
  ai_auto_interval_minutes: number;
  ai_auto_batch_size: number;
  ai_auto_last_run_at: string | null;
  ai_auto_last_result: Record<string, unknown> | null;
  ai_auto_consecutive_failures: number;
  ai_auto_disabled_reason: string | null;
  ingest_api_key_preview: string;
  updated_at: string;
  updated_by: string | null;
}

export interface AiAutoStatus {
  enabled: boolean;
  interval_minutes: number;
  batch_size: number;
  last_run_at: string | null;
  last_result: Record<string, unknown> | null;
  consecutive_failures: number;
  disabled_by_failures: boolean;
  disabled_reason: string | null;
  checked_today: number;
}

export type AiAutoRunOutcome = 'started' | 'completed' | 'failed' | 'stale';
export type AiAutoRunSource = 'cron' | 'manual_run_now';

export interface AiAutoRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  outcome: AiAutoRunOutcome;
  analyzed: number;
  yes: number;
  no: number;
  failed_batches: number;
  error: string | null;
  request_id: number | null;
  source: AiAutoRunSource;
}

export interface ActivityLogRow {
  id: number;
  actor_id: string | null;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

export type ProfilePriority = 'none' | 'first' | 'second';

export interface LaunchHistoryEntry {
  at: string;
  by: string | null;
}

export interface BrowserProfileRunStats {
  runId?: string | null;
  accountArea?: string | null;
  scanned?: number;
  matched?: number;
  excluded?: number;
  notMatching?: number;
  duplicate?: number;
  sent?: number;
  pending?: number;
  failed?: number;
  areasPending?: number;
}

export interface BrowserProfile {
  id: string;
  profile_name: string;
  ix_profile_id: string;
  group_name: string | null;
  account_area: string | null;
  latitude: number | null;
  longitude: number | null;
  last_launched_at: string | null;
  last_completed_at?: string | null;
  last_run_stats?: BrowserProfileRunStats | null;
  launched_by_name: string | null;
  launched_by_email: string | null;
  launch_history: LaunchHistoryEntry[];
  notes: string | null;
  is_active: boolean;
  profile_priority: ProfilePriority;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BrowserProfilePerformanceRow {
  profile_id: string;
  profile_name: string;
  ix_profile_id: string;
  account_area: string | null;
  profile_priority: ProfilePriority;
  launch_count: number;
  scraped_posts: number;
  initial_leads: number;
  contacted: number;
  interested: number;
  top_service: string | null;
}

// ---------------------------------------------------------------------------
// Quick Chat
// ---------------------------------------------------------------------------
export type ChatProtocol = 'rcs' | 'sms' | 'unknown';
export type ChatDirection = 'incoming' | 'outgoing';

export interface ChatConversation {
  id: string;
  phone_e164: string;
  bridge_conversation_id: string | null;
  protocol: ChatProtocol;
  last_message_at: string | null;
  last_incoming_at: string | null;
  last_outgoing_at: string | null;
  last_direction: ChatDirection | null;
  last_preview: string;
  last_read_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ChatConversationSummary = Pick<
  ChatConversation,
  | 'phone_e164'
  | 'protocol'
  | 'last_message_at'
  | 'last_incoming_at'
  | 'last_outgoing_at'
  | 'last_direction'
  | 'last_read_at'
>;

export interface ChatAttachmentMeta {
  attachment_id?: string;
  name?: string;
  mime?: string;
  size?: number;
  storage_path?: string;
  width?: number;
  height?: number;
}

export interface ChatMessageReaction {
  emoji: string;
  count: number;
  from_me?: boolean;
  from_contact?: boolean;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  bridge_message_id: string | null;
  direction: ChatDirection;
  body: string;
  attachments: ChatAttachmentMeta[];
  reactions?: ChatMessageReaction[];
  status: string;
  origin: '' | 'crm' | 'phone';
  outbox_id: string | null;
  sent_at: string;
  created_at: string;
}

export type ChatOutboxStatus =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'confirmed'
  | 'rejected'
  | 'ambiguous'
  | 'canceled';

export interface ChatOutboxItem {
  id: string;
  conversation_id: string;
  body: string;
  attachments: ChatAttachmentMeta[];
  status: ChatOutboxStatus;
  detail: string;
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface ChatBridgeStatus {
  id: number;
  state: string;
  detail: string;
  updated_at: string;
}
