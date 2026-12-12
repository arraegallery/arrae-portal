import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const showType = pgEnum("show_type", ["Volume", "Takeover", "ARRAE Finds"]);

export const applicationStatus = pgEnum("application_status", [
  "New",
  "In review",
  "Shortlist",
  "Waitlist",
  "Selected",
  "Request other works",
  "Not selected",
  "Withdrawn",
]);

export const workStatus = pgEnum("work_status", [
  "Submitted",
  "In review",
  "Shortlist",
  "Requested",
  "Selected",
  "Waitlist",
  "Not included",
  "Unavailable",
]);

export const shows = pgTable("shows", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: showType("type").notNull(),
  opensOn: date("opens_on"),
  closesOn: date("closes_on"),
  applicationDeadline: date("application_deadline"),
  decisionsDueOn: date("decisions_due_on"),
  /** Shown to artists in their portal, where they can submit or put works forward. */
  openForSubmissions: boolean("open_for_submissions").default(false).notNull(),
  /** Until this is on, artists see "Under review" instead of the decision. */
  decisionsReleased: boolean("decisions_released").default(false).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const artists = pgTable("artists", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  website: text("website"),
  social: text("social"),
  education: text("education"),
  bio: text("bio"),
  arraeBio: text("arrae_bio"),
  internalNotes: text("internal_notes"),
  photoAttachmentId: text("photo_attachment_id"),
  photoPath: text("photo_path"),
  cvAttachmentId: text("cv_attachment_id"),
  cvPath: text("cv_path"),
  onboarding: jsonb("onboarding").$type<Record<string, unknown>>().default({}).notNull(),
  shopifyCollectionHandle: text("shopify_collection_handle"),
  airtableRecordIds: text("airtable_record_ids").array().default([]).notNull(),
  /** When the artist last signed in or opened their studio (updated at most every 10 minutes). */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const applications = pgTable("applications", {
  id: text("id").primaryKey(),
  artistId: text("artist_id")
    .notNull()
    .references(() => artists.id, { onDelete: "cascade" }),
  showId: text("show_id").references(() => shows.id),
  status: applicationStatus("status").notNull().default("New"),
  submittedOn: date("submitted_on"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  artistNotifiedAt: timestamp("artist_notified_at", { withTimezone: true }),
  /** How many more works ARRAE has invited the artist to add to this application (even after the show closes). */
  extraWorksLeft: integer("extra_works_left").default(0).notNull(),
  flag: text("flag"),
  airtableStatus: text("airtable_status"),
  airtableRecordId: text("airtable_record_id"),
});

export const works = pgTable("works", {
  id: text("id").primaryKey(),
  artistId: text("artist_id").references(() => artists.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  year: text("year"),
  category: text("category"),
  medium: text("medium"),
  description: text("description"),
  priceUsd: numeric("price_usd", { precision: 10, scale: 2 }),
  sizeAsEntered: text("size_as_entered"),
  width: real("width"),
  height: real("height"),
  depth: real("depth"),
  unit: text("unit").default("in").notNull(),
  framed: boolean("framed").default(false).notNull(),
  panels: integer("panels").default(1).notNull(),
  shape: text("shape").default("rect").notNull(),
  sizeConfidence: text("size_confidence"),
  processVideo: text("process_video"),
  coaRequested: boolean("coa_requested").default(false).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  photosRequestedAt: timestamp("photos_requested_at", { withTimezone: true }),
  photosRequestNote: text("photos_request_note"),
  shopifyReviewedAt: timestamp("shopify_reviewed_at", { withTimezone: true }),
  shopifyProductId: text("shopify_product_id"),
  shopifyHandle: text("shopify_handle"),
  /** Set when the work sold (by ARRAE now, by the Shopify sync later). Independent of archivedAt. */
  soldAt: timestamp("sold_at", { withTimezone: true }),
  /**
   * Set when the artist (or ARRAE) archives the work: hidden from new open calls and tucked
   * away in the studio, but never deleted. A work can be both archived and sold; neither
   * clears the other, so a Shopify sync can set soldAt without caring about this.
   */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /** Email of whoever archived it. */
  archivedBy: text("archived_by"),
  duplicateOf: text("duplicate_of"),
  submittedOn: date("submitted_on"),
  airtableRecordId: text("airtable_record_id"),
});

export const workImages = pgTable("work_images", {
  id: text("id").primaryKey(), // Airtable attachment id for imported images
  workId: text("work_id")
    .notNull()
    .references(() => works.id, { onDelete: "cascade" }),
  position: integer("position").default(0).notNull(),
  storagePath: text("storage_path"), // full-size copy in Supabase Storage
  thumbPath: text("thumb_path"), // ~700px copy for grids
  widthPx: integer("width_px"),
  heightPx: integer("height_px"),
});

/** A work being considered for a show, with its own decision. */
export const showWorks = pgTable(
  "show_works",
  {
    showId: text("show_id")
      .notNull()
      .references(() => shows.id, { onDelete: "cascade" }),
    workId: text("work_id")
      .notNull()
      .references(() => works.id, { onDelete: "cascade" }),
    status: workStatus("status").notNull().default("Submitted"),
    note: text("note"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    receivedBy: text("received_by"),
    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
    pickedUpBy: text("picked_up_by"),
    /** Anything wrong with the work when it arrived (scratches, broken frame, missing hardware). Empty = nothing noted. */
    damageNote: text("damage_note"),
    damageNotedAt: timestamp("damage_noted_at", { withTimezone: true }),
    damageNotedBy: text("damage_noted_by"),
  },
  (t) => [primaryKey({ columns: [t.showId, t.workId] })],
);

/**
 * A curator's private sandbox for a show: any work from anywhere, freely added, removed
 * and reordered. Nothing here is a decision; promoting a work makes it a Shortlist
 * ("possible choice") entry in show_works. Never shown to artists.
 */
export const sandboxItems = pgTable(
  "sandbox_items",
  {
    showId: text("show_id")
      .notNull()
      .references(() => shows.id, { onDelete: "cascade" }),
    workId: text("work_id")
      .notNull()
      .references(() => works.id, { onDelete: "cascade" }),
    position: integer("position").default(0).notNull(),
    note: text("note"),
    addedAt: timestamp("added_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.showId, t.workId] })],
);

export const waitlist = pgTable("waitlist", {
  artistId: text("artist_id")
    .primaryKey()
    .references(() => artists.id, { onDelete: "cascade" }),
  rank: integer("rank").notNull(),
  fromShowId: text("from_show_id").references(() => shows.id),
  since: date("since"),
  note: text("note"),
  worksWanted: text("works_wanted"),
  carryForward: boolean("carry_forward").default(true).notNull(),
  volumesWaited: integer("volumes_waited").default(1).notNull(),
});

/** Private curator notes and an audit trail of decisions. */
export const activity = pgTable("activity", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  artistId: text("artist_id").references(() => artists.id, { onDelete: "cascade" }),
  workId: text("work_id").references(() => works.id, { onDelete: "cascade" }),
  showId: text("show_id").references(() => shows.id),
  kind: text("kind").notNull(), // note | status | waitlist
  body: text("body").notNull(),
  actor: text("actor"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Every change to a work's details, old and new value, by ARRAE or the artist. */
export const workChanges = pgTable("work_changes", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  workId: text("work_id")
    .notNull()
    .references(() => works.id, { onDelete: "cascade" }),
  artistId: text("artist_id").references(() => artists.id, { onDelete: "set null" }),
  field: text("field").notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  actor: text("actor"),
  actorRole: text("actor_role").notNull().default("arrae"), // arrae | artist
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** The conversation between ARRAE and one artist, visible to both. */
export const artistMessages = pgTable("artist_messages", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  artistId: text("artist_id")
    .notNull()
    .references(() => artists.id, { onDelete: "cascade" }),
  sender: text("sender").notNull(), // arrae | artist
  body: text("body").notNull(),
  actor: text("actor"),
  readByArraeAt: timestamp("read_by_arrae_at", { withTimezone: true }),
  readByArtistAt: timestamp("read_by_artist_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** ARRAE team members beyond the owners in ADMIN_EMAILS. Staff (interns) get messages and logistics only. */
export const teamMembers = pgTable("team_members", {
  email: text("email").primaryKey(),
  name: text("name"),
  role: text("role").notNull().default("staff"), // staff
  addedBy: text("added_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

/** A range of days and hours when artists can book a drop-off or pick-up for a show. */
export const bookingWindows = pgTable("booking_windows", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  showId: text("show_id")
    .notNull()
    .references(() => shows.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // dropoff | pickup
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  dayStart: text("day_start").notNull().default("11:00"), // HH:MM, gallery time
  dayEnd: text("day_end").notNull().default("17:00"),
  weekdays: text("weekdays").notNull().default("1,2,3,4,5,6"), // 0 = Sunday
  slotMinutes: integer("slot_minutes").notNull().default(30),
  capacity: integer("capacity").notNull().default(1),
  location: text("location"),
  note: text("note"),
  open: boolean("open").notNull().default(true),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const bookings = pgTable("bookings", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  windowId: integer("window_id")
    .notNull()
    .references(() => bookingWindows.id, { onDelete: "cascade" }),
  artistId: text("artist_id")
    .notNull()
    .references(() => artists.id, { onDelete: "cascade" }),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  note: text("note"),
  bookedBy: text("booked_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
});

/** Someone who started an application on /apply: email first, then terms, then the form. */
export const applicantSignups = pgTable("applicant_signups", {
  email: text("email").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastLinkAt: timestamp("last_link_at", { withTimezone: true }),
  termsAgreedAt: timestamp("terms_agreed_at", { withTimezone: true }),
  termsVersion: text("terms_version"),
  draftId: text("draft_id"),
  showId: text("show_id").references(() => shows.id, { onDelete: "set null" }),
  artistId: text("artist_id").references(() => artists.id, { onDelete: "set null" }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  // Reminders ARRAE sent to finish the application.
  nudgedAt: timestamp("nudged_at", { withTimezone: true }),
  nudgeCount: integer("nudge_count").default(0).notNull(),
  // The application's typed answers, saved as they go (photos aren't kept until they submit).
  formDraft: jsonb("form_draft").$type<Record<string, unknown>>(),
  draftSavedAt: timestamp("draft_saved_at", { withTimezone: true }),
});

/** People who unsubscribed from ARRAE announcements and reminders. Account emails (sign-in, messages, agreements) still go out. */
export const emailOptOuts = pgTable("email_opt_outs", {
  email: text("email").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  source: text("source"),
});

/** Small key/value settings, such as the private calendar feed token. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export type Artist = typeof artists.$inferSelect;
export type Work = typeof works.$inferSelect;
export type Show = typeof shows.$inferSelect;
export type Application = typeof applications.$inferSelect;

/**
 * A Partnership Agreement sent to one artist and signed in the portal. The text is
 * frozen when it is sent, so later edits to the template never change a signed copy.
 */
export const agreements = pgTable("agreements", {
  id: text("id").primaryKey(),
  artistId: text("artist_id")
    .notNull()
    .references(() => artists.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  bodyHash: text("body_hash").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
  sentBy: text("sent_by").notNull(),
  galleryName: text("gallery_name").notNull(),
  galleryTitle: text("gallery_title").notNull(),
  gallerySignature: text("gallery_signature"), // PNG data URL, or null for a typed signature
  artistName: text("artist_name"),
  artistSignature: text("artist_signature"), // PNG data URL
  artistEmail: text("artist_email"),
  artistIp: text("artist_ip"),
  artistUserAgent: text("artist_user_agent"),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  pdfPath: text("pdf_path"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  remindersSent: integer("reminders_sent").default(0).notNull(),
  lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
});

/**
 * Files kept for one artist: invoices, payment statements, W-9s, certificates and so on.
 * ARRAE or the artist can upload. Signed agreements are listed alongside from the agreements table.
 */
export const documents = pgTable("documents", {
  id: text("id").primaryKey(),
  artistId: text("artist_id")
    .notNull()
    .references(() => artists.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // invoice | payment | w9 | coa | contract | other
  title: text("title").notNull(),
  storagePath: text("storage_path").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type"),
  sizeBytes: integer("size_bytes"),
  showId: text("show_id").references(() => shows.id, { onDelete: "set null" }),
  note: text("note"),
  visibleToArtist: boolean("visible_to_artist").default(true).notNull(),
  uploadedBy: text("uploaded_by").notNull(),
  uploadedByRole: text("uploaded_by_role").notNull(), // arrae | artist
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Gallery calendar entries ARRAE adds: openings, private events, installs, closures. Show runs come from `shows`. */
export const galleryEvents = pgTable("gallery_events", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  kind: text("kind").notNull().default("event"), // event | opening | install | private | closed | other
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on"), // inclusive; null = one day
  startTime: text("start_time"), // HH:MM, gallery time
  endTime: text("end_time"),
  location: text("location"),
  notes: text("notes"),
  showId: text("show_id").references(() => shows.id, { onDelete: "set null" }),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Gallery Assistants: the people who staff the gallery. Separate from the portal team
 * (team_members), because an assistant only ever sees the schedule, never artist data.
 */
export const assistants = pgTable("assistants", {
  email: text("email").primaryKey(),
  name: text("name").notNull(),
  preferredName: text("preferred_name"), // what the team calls them, e.g. "Ming"
  phone: text("phone"),
  color: text("color").notNull().default("violet"),
  calendarToken: text("calendar_token").notNull(), // private .ics feed of their own shifts
  addedBy: text("added_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
});

/** One person's shift. assistant_email null = an open shift nobody has yet. Times are gallery time (Miami). */
export const shifts = pgTable("shifts", {
  id: text("id").primaryKey(),
  date: date("date").notNull(),
  startTime: text("start_time").notNull(), // HH:MM
  endTime: text("end_time").notNull(),
  kind: text("kind").notNull().default("standard"), // standard | opening | special | setup | breakdown | install | other
  title: text("title"),
  /** Hours not fixed yet: the assistant works them out with `coordinateWith`. start/end are a placeholder. */
  timeTbd: boolean("time_tbd").notNull().default(false),
  maxHours: real("max_hours"),
  coordinateWith: text("coordinate_with"),
  eventId: text("event_id").references(() => galleryEvents.id, { onDelete: "set null" }),
  assistantEmail: text("assistant_email").references(() => assistants.email, { onDelete: "set null" }),
  notes: text("notes"),
  hoursReminderAt: timestamp("hours_reminder_at", { withTimezone: true }),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** A request to hand a shift to someone else. The first teammate to accept takes it. */
export const shiftSwaps = pgTable("shift_swaps", {
  id: text("id").primaryKey(),
  shiftId: text("shift_id")
    .notNull()
    .references(() => shifts.id, { onDelete: "cascade" }),
  fromEmail: text("from_email").notNull(),
  note: text("note"),
  status: text("status").notNull().default("open"), // open | taken | cancelled
  takenBy: text("taken_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

/** Hours actually worked, logged by the assistant after a shift (or added by an owner). */
export const hourLogs = pgTable("hour_logs", {
  id: text("id").primaryKey(),
  shiftId: text("shift_id").references(() => shifts.id, { onDelete: "set null" }),
  email: text("email").notNull(),
  date: date("date").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  minutes: integer("minutes").notNull(),
  note: text("note"),
  cardId: text("card_id"), // interns: the board card this work was for
  loggedBy: text("logged_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** The monthly "here is your schedule, please confirm" email, one row per person per month. */
export const scheduleConfirmations = pgTable(
  "schedule_confirmations",
  {
    email: text("email").notNull(),
    month: text("month").notNull(), // YYYY-MM
    sentAt: timestamp("sent_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.email, t.month] })],
);

/**
 * One intern for one semester. FIU interns (school = "fiu") also get FIU's contract,
 * filled in from these fields, and the end-of-semester packet FIU grades.
 */
export const internships = pgTable("internships", {
  id: text("id").primaryKey(),
  email: text("email").notNull(), // the intern's portal sign-in (a team member)
  name: text("name").notNull(),
  school: text("school"), // "fiu" or null (no school paperwork)
  semester: text("semester").notNull(), // e.g. "Spring 2027"
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  requiredHours: real("required_hours").notNull(),
  managerEmail: text("manager_email"), // a team member who helps oversee deliverables
  duties: text("duties"), // the description of the internship (a paragraph or two) that opens the contract's duties box
  // Key responsibilities and learning outcomes: printed under the description and, when `board` is on, a dated card each
  plan: jsonb("plan").$type<{ key: string; text: string; due: string | null; board: boolean }[]>().notNull().default([]),
  // The blank contract the intern's department gave them (storage path). Empty = FIU Art + Art History's standard form.
  ownContractPath: text("own_contract_path"),
  ownContractName: text("own_contract_name"),
  ownContractAt: timestamp("own_contract_at", { withTimezone: true }),
  ownContractNote: text("own_contract_note"), // what the portal could fill on it
  // From the intern (FIU contract)
  pantherId: text("panther_id"),
  studentEmail: text("student_email"),
  phone: text("phone"),
  course: text("course"), // ARH4941 | ART4941 | PGY4940 | ARH5940 | ART5940
  credits: integer("credits"), // 0 | 3 | 6
  detailsAt: timestamp("details_at", { withTimezone: true }),
  studentSignature: text("student_signature"), // PNG data URL
  studentSignedAt: timestamp("student_signed_at", { withTimezone: true }),
  supervisorSignature: text("supervisor_signature"),
  supervisorSignedAt: timestamp("supervisor_signed_at", { withTimezone: true }),
  supervisorSignedBy: text("supervisor_signed_by"),
  fiuSignedPath: text("fiu_signed_path"), // the fully signed contract FIU sent back (storage path)
  fiuSignedAt: timestamp("fiu_signed_at", { withTimezone: true }),
  // End of semester
  finalReport: text("final_report"),
  finalReportAt: timestamp("final_report_at", { withTimezone: true }), // when the intern marked it finished
  evaluation: text("evaluation"), // owner only
  evaluationSignature: text("evaluation_signature"),
  evaluationSignedAt: timestamp("evaluation_signed_at", { withTimezone: true }),
  welcomeSentAt: timestamp("welcome_sent_at", { withTimezone: true }),
  behindAlertAt: date("behind_alert_at"),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** A task or project on an intern's board. */
export const internCards = pgTable("intern_cards", {
  id: text("id").primaryKey(),
  internshipId: text("internship_id")
    .notNull()
    .references(() => internships.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status").notNull().default("todo"), // todo | doing | review | done
  dueDate: date("due_date"),
  planKey: text("plan_key"), // made from this key of internships.plan
  checklist: jsonb("checklist").$type<{ text: string; done: boolean }[]>().notNull().default([]),
  sort: integer("sort").notNull().default(0),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  doneAt: timestamp("done_at", { withTimezone: true }),
  // Reminder emails already sent, so the daily job never repeats one
  remindedSoonAt: timestamp("reminded_soon_at", { withTimezone: true }),
  remindedDueAt: timestamp("reminded_due_at", { withTimezone: true }),
  remindedLateAt: timestamp("reminded_late_at", { withTimezone: true }),
});

/** A file or link on a card. Starred ones are the "examples of work" in the FIU packet. */
export const internFiles = pgTable("intern_files", {
  id: text("id").primaryKey(),
  internshipId: text("internship_id")
    .notNull()
    .references(() => internships.id, { onDelete: "cascade" }),
  cardId: text("card_id").references(() => internCards.id, { onDelete: "cascade" }),
  storagePath: text("storage_path"),
  url: text("url"),
  fileName: text("file_name").notNull(),
  contentType: text("content_type"),
  sizeBytes: integer("size_bytes"),
  workSample: boolean("work_sample").notNull().default(false),
  uploadedBy: text("uploaded_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const internComments = pgTable("intern_comments", {
  id: text("id").primaryKey(),
  cardId: text("card_id")
    .notNull()
    .references(() => internCards.id, { onDelete: "cascade" }),
  author: text("author").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** The intern's weekly reflection (the FIU journal), one per week starting Monday. */
export const internJournal = pgTable(
  "intern_journal",
  {
    internshipId: text("internship_id")
      .notNull()
      .references(() => internships.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    body: text("body").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.internshipId, t.weekStart] })],
);

// ---------------------------------------------------------------------------
// Finance (owner only): Shopify sales, what each artist is owed, and payouts.
// ---------------------------------------------------------------------------

/** One Shopify order, copied by the finance sync. Totals are in USD, before any refunds. */
export const finOrders = pgTable("fin_orders", {
  /** Shopify order gid (gid://shopify/Order/…). */
  id: text("id").primaryKey(),
  /** "#1099" */
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  /** pos, web, shopify_draft_order, … */
  source: text("source"),
  financialStatus: text("financial_status"),
  gateways: text("gateways").array().default([]).notNull(),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }),
  tax: numeric("tax", { precision: 12, scale: 2 }),
  shipping: numeric("shipping", { precision: 12, scale: 2 }),
  total: numeric("total", { precision: 12, scale: 2 }),
  refunded: numeric("refunded", { precision: 12, scale: 2 }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * One line of a Shopify order. Shopify's fields are refreshed by every sync; the match
 * (artist, work, kind) and any override are ARRAE's and are never overwritten by a sync
 * once someone set them by hand.
 */
export const finLines = pgTable("fin_lines", {
  /** Shopify line item gid. */
  id: text("id").primaryKey(),
  orderId: text("order_id")
    .notNull()
    .references(() => finOrders.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  vendor: text("vendor"),
  sku: text("sku"),
  productId: text("product_id"),
  quantity: integer("quantity").notNull(),
  /** Quantity still sold after refunds and removals. */
  currentQuantity: integer("current_quantity").notNull(),
  /** What the buyer paid for the line after every discount, before tax, for the original quantity. */
  netPrice: numeric("net_price", { precision: 12, scale: 2 }).notNull(),
  listPrice: numeric("list_price", { precision: 12, scale: 2 }),
  /** sale (artist gets a share) · deposit (custom-work deposit) · arrae (ARRAE's own, nobody to pay) · ignore (shipping, fees, tests) */
  kind: text("kind").default("sale").notNull(),
  artistId: text("artist_id").references(() => artists.id, { onDelete: "set null" }),
  workId: text("work_id").references(() => works.id, { onDelete: "set null" }),
  /** product · vendor · rule · manual — how the artist was found. Null = not matched yet. */
  matchedBy: text("matched_by"),
  /** Artist's share in percent when it differs from the usual rule (e.g. 60). */
  sharePct: numeric("share_pct", { precision: 5, scale: 2 }),
  /** A fixed amount owed to the artist for this line, replacing the calculation (e.g. after free shipping). */
  amountOverride: numeric("amount_override", { precision: 12, scale: 2 }),
  note: text("note"),
  payoutId: text("payout_id"),
  /** The amount actually paid for this line, frozen when it is marked paid. */
  paidAmount: numeric("paid_amount", { precision: 12, scale: 2 }),
});

/** A payment to an artist (usually Zelle). Lines and adjustments point at it. Voiding puts them back to owed. */
export const finPayouts = pgTable("fin_payouts", {
  id: text("id").primaryKey(),
  artistId: text("artist_id")
    .notNull()
    .references(() => artists.id, { onDelete: "cascade" }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  paidOn: date("paid_on").notNull(),
  method: text("method").default("Zelle").notNull(),
  reference: text("reference"),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidedBy: text("voided_by"),
});

/**
 * Money owed to (+) or by (−) an artist that isn't a Shopify sale: a takeover deposit to
 * give back, a cash sale, a correction.
 */
export const finAdjustments = pgTable("fin_adjustments", {
  id: text("id").primaryKey(),
  artistId: text("artist_id")
    .notNull()
    .references(() => artists.id, { onDelete: "cascade" }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  dueOn: date("due_on").notNull(),
  label: text("label").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  payoutId: text("payout_id"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

/**
 * A takeover's money terms: the artist (or collective) pays a flat fee plus a refundable
 * deposit; their sales are theirs until the fee is earned back, then ARRAE keeps a
 * commission (10%).
 */
export const finTakeoverTerms = pgTable("fin_takeover_terms", {
  showId: text("show_id")
    .primaryKey()
    .references(() => shows.id, { onDelete: "cascade" }),
  fee: numeric("fee", { precision: 12, scale: 2 }).default("0").notNull(),
  deposit: numeric("deposit", { precision: 12, scale: 2 }).default("0").notNull(),
  commissionPct: numeric("commission_pct", { precision: 5, scale: 2 }).default("10").notNull(),
  note: text("note"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Remembered matches for custom sale lines: a title or a vendor that always means this artist (or ARRAE / ignore). */
export const finMatchRules = pgTable("fin_match_rules", {
  /** "title:<normalized title>" or "vendor:<normalized vendor>" */
  key: text("key").primaryKey(),
  artistId: text("artist_id").references(() => artists.id, { onDelete: "cascade" }),
  kind: text("kind").default("sale").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** A bank or card account whose transactions ARRAE sorts into categories. Linked through Teller, or filled by statement uploads. */
export const finBankAccounts = pgTable("fin_bank_accounts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  institution: text("institution"),
  /** last 4 digits */
  mask: text("mask"),
  /** checking, savings, credit_card, … */
  kind: text("kind"),
  /** teller · upload */
  source: text("source").notNull(),
  tellerAccountId: text("teller_account_id"),
  tellerEnrollmentId: text("teller_enrollment_id"),
  /** The Teller access token, encrypted (AES-GCM). Useless without ARRAE's Teller certificate. */
  tokenEnc: text("token_enc"),
  /** Turn on if deposits show as money out (some banks/cards report signs the other way). */
  flipSign: boolean("flip_sign").default(false).notNull(),
  balance: numeric("balance", { precision: 12, scale: 2 }),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  hiddenAt: timestamp("hidden_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** One bank or card transaction. amount: + money in, − money out. */
export const finBankTxns = pgTable("fin_bank_txns", {
  /** Teller's transaction id, or "csv_<hash>" for an uploaded statement line. */
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => finBankAccounts.id, { onDelete: "cascade" }),
  postedOn: date("posted_on").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  description: text("description").notNull(),
  counterparty: text("counterparty"),
  bankCategory: text("bank_category"),
  /** posted · pending */
  status: text("status").default("posted").notNull(),
  category: text("category"),
  /** rule · auto · manual */
  categorizedBy: text("categorized_by"),
  /** The artist payout this debit paid. */
  payoutId: text("payout_id"),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** "When the description contains X, the category is Y." */
export const finBankRules = pgTable("fin_bank_rules", {
  id: text("id").primaryKey(),
  match: text("match").notNull(),
  category: text("category").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
