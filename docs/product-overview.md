# Product Overview

## Product summary

The [Blood implementation](../board-blood/README.md) serves production.
[ADR 0078](adr/0078-blood-runtime.md) describes the runtime. Older ADRs
record historical choices. The following interaction rules apply:

1. Search offers a field palette on empty focus and after a space. Escape
   dismisses suggestions before leaving the field without erasing the query.
   Phones get a full-width editor. Invalid input stays editable, a failed
   suggestion request does not prevent submission, and removing a format
   filter preserves the rest of the query. Quoted tag and creator prefixes
   still offer matches after the closing quote. Moving the caret alone must
   not clear a syntax error unless a completion replaces it.
   A mixed-result page links directly
   to the first group of content matches and shows its count.
2. Quick upload distinguishes ready files from files needing attention and
   supports mixed audiences. With three or more selections the chooser offers
   direct jumps. A detailed receipt identifies the file and published audience;
   **New upload** starts a separate draft. Failed local cleanup never reposts.
3. Edit details supports in-place read retry and compares the latest version
   with the proposed changes before resolving conflicts. Check title and tag
   byte limits after trimming and normalizing, mark the invalid field and
   block Save (including Enter) until corrected. Crop zoom centers the
   selection then preserves the viewed point when the workspace resizes or
   the coordinate panel folds. Dragging between handles on an outline resizes
   that edge. Fit exits pan, Reset clears zoom
   and pan, Enter applies coordinate fields, and Escape, pointer cancellation
   or window blur during a drag restore the previous rectangle.
4. Creator captions independently scale from 50% to 150%. Layer navigation,
   one-pixel arrow nudges and keyboard resizing with plus/minus complement
   pointer manipulation. Shift changes the step to ten pixels, including
   when Shift+Minus produces an underscore. Cancelling a gesture restores the starting placement.
   **Review & publish** opens the same composition used for export.
5. Settings identifies the account and links to the profile. A nonblank
   display name is required and the field counts up to 80 characters. Show
   the full name when clipped, updating the preview on resize as well as edits.
   Reports, Safety, Duplicates, Failures and Users share administration
   navigation. Decisions show contextual errors and a way to refresh stale
   review items. Role and report confirmations identify the action completed.
   Automated safety signals remain advisory.

`the-board` is a browse-first meme app for public media posts with lightweight social interaction, simple admin moderation, and a strong visual identity.

The product should let guests browse public content immediately, let authenticated users participate through uploads, reporting, and ownership flows, and keep the core rules understandable even as the system behind them grows more capable.

## Working principles

- Prefer clarity over maximum speed or cleverness.
- Use AI to implement the work, reviewed and refined before it merges.
- Build in small vertical slices, not broad horizontal layers.
- Prefer short decision notes over long speculative planning.
- When stuck, choose the smallest end-to-end step that moves the slice forward.
- After each meaningful step, write down what changed and what comes next.
- Keep the client browser-rendered. Use Blood for application policy and
  narrow JavaScript hosts for browser and service APIs.
- Check the real application with synthetic fixtures and explicit waits for
  asynchronous state. See [development tooling](tooling.md).

## Users

- Guest: browses public memes and public meme detail pages.
- User: browses, uploads, and manages their own memes.
- Admin: reviews reports, public Safety Flags, indexing failures and duplicate
  suggestions in `/admin`, hides or deletes memes, and manages admin roles via
  `/admin/users`.

## Core experience

- Browsing public memes should work without signing in.
- Public browsing may show a short client-side loading state before feed data appears. On the homepage, both lazy route loading and the initial feed read keep the “Latest memes” heading available to assistive technology (visually shown at all widths), show card skeletons, and announce that the latest feed is loading through an accessible live status; the content area never appears blank.
  A fresh visit to the unfiltered homepage can show the authorized feed before
  the full application downloads. Links and native search are usable immediately;
  unavailable actions are dimmed and inert. Activating those controls must not
  reset the scroll position, clear a search in progress or fetch the feed again
  on an uninterrupted visit. A focus or visibility change during startup
  invalidates the opening read so stale account controls cannot activate.
  Keep a typed query and its selection across that interruption only if the
  fresh feed belongs to the same viewer.
  Before the page shell is ready, show the Board mark rather than bare
  loading text. Respect reduced motion and announce progress to screen readers.
- When the unfiltered public feed has no posts, the homepage explicitly says
  that there is nothing to show yet rather than leaving the content area blank.
  An empty media-filtered feed instead names the unavailable media type, makes
  clear that other media may still exist, and offers a “Show all posts” action.
- The feed should feel rich, media-led, and scan-friendly rather than toy-like;
  authored context stays visible while generated index metadata remains secondary.
  Dark charcoal surfaces and warm off-white text frame the media; mint distinguishes
  links and primary actions. Inter is the reading face, with Space Mono reserved
  for technical text and keyboard cues.
- Opening a meme should lead to a canonical detail page with fuller context.
- Signed-out users should clearly see that participation exists, even when controls are disabled.
- Moderation should feel simple for admins, even if the system behind it becomes more sophisticated.

## Functional requirements

### Content

- A meme has one primary media item.
- Supported media types are images, GIFs, and videos.
- Title is optional. A blank or whitespace-only title is stored as no title.
  “Untitled meme” is an accessible fallback, not a visible card title. The app does not store or index that
  fallback as a title. Untitled posts remain searchable by tags and indexed
  media content.
- Tags are canonicalized and reusable.
- Canonical user-authored metadata remains distinct from indexed content. Each
  completed Meme Index stores OCR text, a literal description, optional video
  transcript, AI Tags, a Safety Flag, and provider/model provenance.
- Legacy indexes include images, videos and GIFs. Production does not send
  uploads to an AI model. When separately configured for inference:
  GIF indexing sends up to six sampled stills in playback order as one
  request without changing the animation served to viewers. A sampling or
  indexing failure does not block publication. Model output is derived and
  regenerable. Owners may correct the searchable content (OCR, description,
  transcript, and AI Tags) without changing the Safety Flag or provenance.
- A meme is attributed to its author by their current display name; renaming a
  profile updates the attribution everywhere, with no stored copy to backfill.

### Discovery

- Guests can browse public memes without an account.
- Public meme browsing is reverse-chronological (“Latest memes”), with cursor pagination and all media types mixed together on the web homepage.
  There is no inline homepage media filter or supported homepage `type` parameter;
  legacy `type`/`sort` parameters are removed with history replacement. Media
  filtering is available through the search bar (`type:image`, `type:gif`, `type:video`).
  There is no Top, Most upvoted, or other vote-based ranking. Legacy `sort=top` links and API
  arguments are tolerated as chronological browsing, never as ranking (ADR 0065).
- On mobile web, meme cards and media span the available viewport width without
  side gutters, enclosing borders or corner radii: homepage, search (including creator
  previews), profiles and detail. Titles, tags and header controls keep
  internal readable spacing. Loading skeletons match this edge-to-edge geometry;
  desktop retains page gutters and bordered rounded cards. At 640px and above,
  feed, search/creator previews, profile and detail/Random use a centered
  meme column capped at 500px (31.25rem) through 767px and 560px (35rem) on wider screens. Browsing page
  shells add 20px gutters on either side; admin controls retain their wider workspace.
  The feed, search and details share one reading edge on desktop, so opening
  a post does not shift the media column horizontally. Form and menu controls
  use stronger outlines than passive card edges and dividers.
  The initial feed loading shell matches the final layout. Images/GIFs keep their full intrinsic
  proportions without cropping or a new height cap: long strips may still scroll
  vertically rather than becoming illegibly small. Video height limits and fullscreen
  behavior are unchanged. Below 640px, the existing widths and edge-to-edge media
  remain unchanged.
  Adjacent mobile feed cards use a narrow canvas gap to separate posts without
  insetting their media. Loading skeletons use the same spacing.
- A meme detail page exists as the canonical destination for an individual meme.
  It has one H1 using the authored title or visually hidden “Untitled meme” fallback, and
  the document title uses that same identity. Its title and media are current-page
  content rather than redundant links back to the open detail URL. On mobile the
  post is full-bleed, with no horizontal page gutter, border, or corner radius;
  larger screens retain the constrained bordered card. Every video detail presents
  its transcript as a visible read-along playback aid, or states truthfully that
  indexing is pending or no speech was detected; no disclosure control or native
  caption track is required to discover whether speech is available. A stationary
  long-press on image, GIF, or video media remains available to the browser's
  native context menu so mobile viewers can download or share the source media,
  even when a stopped GIF shows its poster.
- Detail pages form a horizontally navigable browsing session while preserving
  vertical movement for the post, transcript, and indexed context. The return
  row links back to the discovery source or the latest feed and identifies
  Random sessions when relevant. Below 640px, detail sessions show no
  Previous/Next arrow buttons, navigation-control row, or swipe tutorial/hint.
  Desktop (the existing 40rem breakpoint and above) exposes labeled 44px
  Previous/Next buttons alongside the media, with muted, unframed controls
  disabled at unavailable boundaries
  and during navigation. They align around the middle of the media, or higher
  for very tall posts, without overlapping it or adding a row.
  Horizontal swipes navigate. J/L and H/K also navigate without visible
  instructions for desktop users. Desktop pointer dragging does not navigate,
  so text selection remains safe. Horizontal swipes on the video picture navigate without
  also toggling playback; a tap still plays/pauses. Swipe click suppression must
  not consume the next deliberate press on a media or other action control. Other interactive controls,
  including video seeking, sound and fullscreen controls, never initiate a swipe.
  Fullscreen video swipes never navigate. Cancelled gestures never navigate,
  and reduced-motion viewers skip slide animation. Next/Previous resets keep
  the incoming content clear of the sticky navbar: ordinary detail navigation returns to the page top.
  Explicit navigation reveals that navbar and
  resets its direction baseline, so an automatic scroll cannot immediately hide
  it again; subsequent manual scrolling keeps the usual hide/reveal behavior.
  Vertical resets are instant rather than competing with horizontal animation.
  Next follows chronological ordering from the mixed homepage, or media-type
  ordering from a queryless Search browse;
  details without one of those public-feed origins continue through the Latest
  public sequence. Previous retraces only detail pages visited in the current
  browser-history session, and resets after a direct load or new-tab open. Reaching
  the end leaves the current detail visible and reports that no next meme exists.
  Once the current detail resolves, the browser selects the next meme, warms its
  authorized detail data, and preloads its image, GIF, or video. Random retains
  that selected candidate so Next consumes the same prewarmed choice, rather
  than drawing again on click. Only one upcoming media resource is retained;
  obsolete image requests/video buffers are released on replacement or departure.
  Preloading remains best-effort and follows normal private-media authorization
  and cache revalidation—it does not guarantee instant playback. During Next
  movement, the current post stays onscreen with a loading status while discovery
  is pending; duplicate navigation is locked. Discovery failures are reported as
  failures, not as the end of the feed. The route reserves a loading area if the
  warmed detail data is not ready, and the incoming post slides into place;
  stale post content must not stand in for the requested meme (ADR 0045).
  Detail media reserves a loading area until the image/GIF or first video frame
  arrives, with explicit loading feedback. Failed media offers an explicit Retry
  that reloads only the media, not the route/history or edits. Video controls
  remain usable during initial loading. Navigation can leave a slow or failed
  media load without waiting for it. The placeholder reduces collapse but cannot
  guarantee zero layout shift without stored intrinsic image dimensions.
- Every meme card shown to a signed-in viewer states whether a signed-out guest
  can access it. Public, ready memes say they are visible to everyone; Hidden
  memes say Signed-in only. Lifecycle remains a separate not-ready reason.
  In a post header, a mint globe means Public and a lavender lock means
  Signed-in only. Each has a text alternative and a native tooltip.
  Signed-out viewers do not see this redundant status because every meme their
  authorized queries return is already guest-visible (ADRs 0050 and 0053).
- Every feed card links to the detail page through its timestamp and any authored
  title. Untitled cards keep a visually hidden heading for keyboard stepping and
  assistive technology without adding an invisible Tab stop. Still images also link to the
  detail page; video remains an independent playback control with click-anywhere
  play/pause, in-view autoplay, continuous looping, custom progress controls, and
  a viewer-wide remembered volume. Outside fullscreen, videos are contained
  without cropping against a black background: feed players use at most 70% of
  the small viewport height or 42rem, while detail players reserve additional
  viewport space for navigation, title, controls, and actions and retain a usable
  minimum media height. Playback, progress, time, sound, volume, and fullscreen
  controls remain in a persistent bar below the video instead of overlaying its
  content. Keyboard seeks step from the current playback time. A touch volume
  drag previews the change, but the sound icon reflects actual playback until
  release. Fullscreen reserves a bottom row for that control bar and pins the
  video element to both dimensions of the remaining viewport so portrait media
  cannot retain a width-derived overflow height; the whole video remains visible
  without cropping. The fullscreen toggle clearly switches to an Exit fullscreen
  state. Web autoplay has one owner across mounted players: at least 60% of
  the player must intersect the viewport, and normal scrolling chooses the
  eligible player nearest the viewport centre, keeping the current owner on ties.
  J/L, H/K and card focus restrict autoplay to that card until scrolling. The
  entire player, including the controls, still has to meet the 60% threshold,
  even after a resize. A selected image keeps nearby videos paused. Explicit
  Play can override the threshold without a second autoplay request.
  Departing players pause and invalidate pending playback attempts. The visibility
  threshold alone is not sufficient: two nearby videos can both exceed it.
  In-view autoplay begins muted because browsers block audible autoplay without a user
  gesture. Each player offers an explicit sound control; enabling it applies to
  later videos in the current browsing session, while a browser rejection falls
  back to muted playback (ADR 0052). In Blood, explicit mute and volume choices
  update all mounted players without starting or stopping playback. Clicking an autoplaying video pauses it immediately without changing sound.
  Clicking again (or pressing Play) resumes with sound at the saved volume
  and enables audible autoplay for subsequent videos in this tab. The two
  clicks need no special timing. Play respects explicit mute and zero volume.
  Reload resets audible autoplay, so Play can enable it again. A rejected audible autoplay mutes only that
  player, without revoking session consent; a native pause cancels any pending
  fallback. The timestamp stays a secondary permalink.
  Repeated Share, Report, and timestamp controls expose
  accessible names identifying their post by that title, with author and time
  context where needed, on feed, profile, search, and detail surfaces (ADR 0042).
- Animated GIFs start frozen when the viewer prefers reduced motion and autoplay
  otherwise. Clicking or tapping the GIF itself toggles playback on browsing
  cards and detail pages, without a visible Play GIF / Pause GIF overlay.
  Blood shows Play GIF or Stop GIF in a control strip below the artwork,
  part of the same button. Stop shows the browser's poster
  rather than freezing the currently displayed animation frame. The
  media is a native button, retaining keyboard activation, a visible focus ring,
  an accessible playback action name and the indexed media description. The
  card title and timestamp remain
  detail links. This refines the explicit overlay control from ADR 0039.
- At desktop widths (640px and up), detail and Random offer a collapsed
  **Keyboard shortcuts** reference below the post information. It lists even actions unavailable to the
  current viewer: X hides, D requests owner
  deletion with Undo, Shift+D requests permanent moderator removal, E edits,
  R reports, and M toggles video mute/unmute. M uses the existing sound button
  synchronously within the keyboard gesture (browser user activation), preserves
  paused/playing state, restores 75% volume if it was zero, and shares the existing
  session-wide sound preference. It does not grant permanent audible-autoplay
  permission; browser autoplay fallback still applies.
  `Y` uses the post’s Copy action and `Shift+Y` copies its direct media URL.
  These shortcuts also work on feed, search and profile browsing cards. The
  single current detail card remains authoritative when present (including over
  alternate-post previews). Otherwise actions use the explicitly selected card:
  J/L or H/K selects after positioning it, focusing a card control selects it,
  and explicit Play selects its card. Scrolling or removing that card clears
  selection, even on an all-image feed or when scrolling immediately back.
  Stale DOM focus does not retain permission to act. Only M may fall back to
  the actually playing video during ordinary scrolling. Other actions never guess a target from visibility. A selected image
  makes M a no-op; an unavailable action never falls through to a neighboring post.
  Available post commands expose their keys to assistive technology. Linked
  still images name the Open action, title and available media description.
  Shortcuts only activate existing, enabled controls and never sign guests in.
  Hide remains one-way. All existing permissions and destructive confirmation
  dialogs apply; pressing a shortcut never confirms the action. Typing, dialogs,
  the target card's open edit/report form, repeated keydown, modifier shortcuts (except Shift+D),
  navigation loading/transitions and route-owned deletion block action shortcuts.
  Focused non-text controls can invoke them; G then R still opens Random.
  In Blood, the help dialog groups navigation and post commands, and a
  deliberate horizontal drag previews a step. Releasing a short drag or
  cancelling the gesture leaves the current selection unchanged. Reduced
  motion suppresses drag, arrival and movement effects.
  The legend is hidden below 640px, matching the desktop-only shortcut-help
  button. This hides mobile hints without disabling external-keyboard shortcuts.
  The global shortcut help also lists every action regardless of availability.
- Indexed context expansion is a viewer-wide preference: opening or closing the
  detail disclosure (for example, **Description, text in image & tags**) on one
  detail page applies to other
  meme detail pages until the viewer changes it again.
- Every meme card — feed, profile, search, and matching-creator results — exposes
  the media's meaning from its completed Meme Index to assistive technology.
  Image/GIF alternative text, linked-media names, and video playback controls
  (via accessible name or description) use a
  concise combination of the scene description and OCR. Generated descriptions,
  AI Tags, and transcripts do not appear as visible browsing-card metadata;
  unindexed cards retain the title fallback (ADRs 0032 and 0033).
- Each post's author name links to that author's profile page.
- A profile page is an identity and discovery destination: the profile header
  leads with the auth-provider avatar (with an initial fallback) and current
  display name. It shows the joined month and an owner-only Edit profile action.
  The visible post count sits beside the Posts heading and is computed from the
  existing authorized cursor-paginated feed: exact once its final page is
  loaded and shown as a truthful lower bound while more pages remain (ADR 0037).
  People search uses the same avatar treatment for identity continuity.
- Below the header, a profile shows that user's ready posts with the same
  reverse-chronological ordering as the homepage. Guests see public
  posts; every authenticated viewer sees public and Hidden posts. The first post's
  timestamp already communicates recency, so there is no separate date summary.
- Search is open to everyone through one input in the global nav. Typing never
  starts discovery or changes the URL; Enter commits a shareable `/search?q=`
  results route. Keep the query in the search bar, not a second visible heading
  or empty-state caption. Text results retain a screen-reader heading naming
  the query. Media-only browse titles and empty-result headings remain visible.
  Populated results form a navigable outline with result groups beneath
  it and meme-card titles beneath their group. The content-matches heading stays
  available to assistive technology but is not displayed when it is the only
  result group for a text query. Populated format-only searches use the same
  hierarchy: **Browse videos** (H1), **Latest videos** (H2), then titles (H3).
- Anyone — signed in or not — can search creator profiles by their current
  display name and visible, ready memes by relevance over the creator's current
  display name, title, user Tags, AI Tags, OCR text, scene description, and video
  transcript. A post query may combine those sources, so creator and content
  terms narrow together even though attribution remains live. Matching profiles
  appear in a distinct People section only when they have at least one ready
  post visible to the viewer, so every result leads to useful content. Hidden
  posts count for authenticated viewers but not guests. Search also shows
  up to three of each matching creator's latest visible posts directly beneath
  People, with the active media-type refinement applied, so a creator-name query
  enables immediate content discovery without requiring a profile detour.
  The format filter affects previews, not eligibility for People. If no previews
  match, retain the profiles without an empty “From matching creators” group.
  When the format leaves no previews or other posts, name the empty format and
  offer **Show all formats** without dropping the other search terms.
  Content matches omit exact copies of visible previews on every result page;
  copies outside the viewer’s audience never suppress a match.
  Creator names remain out of persisted meme search data; post search joins the
  current display name at read time so profile renames stay live everywhere
  without rewriting authored memes (ADR 0044).
- **Match reasons** beside the post count or the `I` shortcut toggles labeled
  excerpts below the post actions, including on newly loaded results. Start
  each new search with reasons off. Returning to the same results or refreshing
  them in the background preserves the choice. Highlight matching words in the
  title itself and in excerpts from Tags, OCR, descriptions or transcripts. Search,
  indexed details and owner corrections use the same source wording: **Text in
  image**, **Text in GIF** or **Text in video**. Opening a transcript match
  keeps the full **Video transcript** region visible and highlights the matching query
  as a continuous handoff into playback. This relevant excerpt is the only
  generated index copy shown on a search card. Creator-name results instead
  communicate their relevance through the distinct “From matching creators”
  section and live author attribution.
- Changing the committed search query must clear the previous query's results,
  including when the new query's first page is empty or cached. Retained query
  data is stale whenever its arguments differ from the current subscription.
- When a search has no displayed matches but more candidates remain, it scans
  at most three additional pages automatically per committed query. It stops
  on a match, exhaustion or failure. After that budget it says the search is
  incomplete and offers explicit continuation or **Edit search**, which focuses
  the existing query input without clearing it. It never claims no results
  while candidates remain. An exhausted empty result leads with the no-results
  heading and offers **Edit search** and **Browse latest memes**, with filter
  guidance only when a filter is active.
  Failed page loads offer an explicit retry.
- Search honors the full query: every meaningful unquoted word must match, may
  span a post's searchable content and its creator's current display name, while
  quoted text requires an exact contiguous phrase within one source. Unquoted
  dotted acronyms are punctuation- and case-insensitive, so `USR` finds `U.S.R`;
  result context preserves and highlights the original spelling. Natural-language
  meme search ignores common English stopwords, so a meme matching only “the” or
  “from” is excluded; a stopword entered by itself remains searchable as an
  intentional title or Tag query. People search requires every literal name term
  without stopword removal (ADRs 0028, 0040, and 0051).
- Advanced clauses use `field:value`; values containing spaces use quotes.
  Supported clauses are `type:image|gif|video`, `author:"Display Name"`,
  `tag:reaction`, `title:value`, `description:value`, `transcript:value`, and
  `ocr:value`. Bare text and clauses compose with AND semantics, repeated clauses
  are allowed, and Tags match their canonical value. An author-only query returns
  matching People and previews; combining `author:` with post text or a post-field
  clause filters content. Unknown fields, invalid media types, conflicting type
  clauses, and open quotes are errors rather than silently broadened searches.
  Typing or deleting text in the sticky search field keeps the reader’s place
  in the underlying feed. Only submitting the search navigates to results.
  Token-aware nav suggestions expose fields, media types, visible creator names,
  and registered Tags. Arrow keys highlight suggestions; Enter or Tab accepts the
  highlighted suggestion, while Tab retains normal focus traversal when none is
  highlighted. Suggestions may load while typing, but results do not (ADR 0055).
- `type:` can refine a text search or browse all visible posts of that type
  without query text. Type-only browsing is reverse-chronological; text search
  remains relevance-ranked and does not repeat a post across appended result
  pages. Legacy `/search?type=` links remain valid (ADR 0031).
- Search uses the same audience rule as every other discovery surface: guests
  see public ready memes, authenticated viewers also see Hidden ready memes,
  and nobody sees non-ready or deleted memes.
- Meme detail and creator profile pages preserve their discovery origin. Detail
  pages opened from the homepage show “Back to latest memes”; details opened
  from a creator page show “Back to profile”; Search destinations (including
  media browsing) show “Back to results.” Opening a
  creator from a detail page makes the current post the profile's return target,
  while that post retains its parent Search or feed context. Reopening a post
  from the profile therefore remains reversible as profile → post → results or
  feed. A profile retains its own ordering throughout the journey. Same-tab
  return uses the originating browser-history entry, including after Next actions.
  In the installed app and browser, Back and the same-tab return link restore
  the reading position in the feed, Search or profile. Submitting a search
  also saves the current reading position. Back and Forward remember the latest
  position independently for each stream, even without a card click.
  A step in progress saves the destination, not a frame of its animation.
  Scrolling through indexed
  content on a detail page doesn't change that saved position. Keep the same
  card at the same height in the viewport when possible, even if posts appeared
  above it. The first visible feed should already be at that position, not at
  the top followed by a jump. When returning from the same detail, position
  the already open card immediately while the fresh read runs. Follow scrolling
  on that card instead of jumping to the top when results arrive. Keep its controls
  inert until authorized results arrive. Use a slim progress line and accessible
  announcement rather than a toast over the meme. Prefer the visible post
  being opened, and search up to three
  extra pages for it. Never wait for unrelated media; correct late layout
  shifts above the post for up to three seconds after positioning.
  Reload previously appended pages without caching post content;
  fall back to the saved page offset if the card is no longer available. User input
  cancels further alignment during page replay; waiting is bounded to ten seconds and positions to the last
  100 remembered entries. Refresh or new-tab opens retain URL context but not these
  in-memory offsets. Validated, bounded contextual URLs reconstruct route state
  from fresh, currently authorized subscriptions (ADRs 0035, 0036, 0041, and 0059).
- User Tags remain clickable on browsing cards. AI Tags stay out of browsing
  card chrome and are available as clickable search terms in the detail page's
  indexed-context disclosure. Editing ordinary meme metadata never overwrites
  them; owners correct them only through the dedicated Meme Index editor there.
- Keyboard navigation supports the browse-first workflow without replacing
  visible controls: `/` opens and focuses Search. Only `J`/`L` move
  to the next meme and `H`/`K` move to the previous meme by keyboard.
  Arrow keys never navigate memes; they retain native scrolling, text selection,
  search suggestions and media/control behavior. Only single-meme detail and
  Random sessions show side arrows on desktop. Mobile swipes and keyboard
  steps remain available in scrolling lists. They align the card below the
  measured sticky navbar plus a 12px gap. Keep title focus for Enter and
  shortcuts without highlighting it during a step. Tab navigation still shows
  a clear focus ring. Overview steps stop at the first/last loaded card and
  dismiss the previous card’s open action menu.
  H/J/K/L also work with a focused button, link, media player or
  non-text control; overview navigation starts from that control's containing
  card rather than restarting at the first card. Session letter navigation is
  captured before focused controls can stop propagation, without firing twice.
  From a focused card title, including after stepping through search results,
  `/` and `G` then `S` both refocus Search without changing the query.
  `G` then `H`, `S`, or `R` goes home, opens Search, or opens a random meme; and
  `?` opens the shortcut reference, including from a focused card title.
  Desktop also has a 44px keyboard-icon button
  matching the hamburger geometry, with mint hover feedback and an accessible
  “Keyboard shortcuts” label; it is hidden on mobile. Shortcuts do not run while the viewer types
  in a text field/editor, uses a select, or interacts with a dialog. Arrow keys
  and non-navigation shortcuts continue to respect interactive controls; the
  navigation-letter and detail-action exceptions refine the original broad
  control guard (ADR 0048). Modified browser
  shortcuts, IME composition and Shift+Arrow text selection are not intercepted.
  `G` then `H` retains priority over single-key previous navigation, and detail
  keys never also move overview-card focus.
- A global "Random" action is open to everyone. It is available in the hamburger menu on
  every screen size, with a minimum 44px-high target on mobile. The menu is
  closed by default, leaving the header free of a separate Random button.
  Clicking it lands on a random visible, ready meme's detail page and starts a Random session: each
  horizontal Next action chooses another eligible random meme, while Previous
  retraces memes already visited in that browser-history session. Random excludes
  the open meme whenever another eligible post exists, so repeated actions
  reliably change the content. If no other eligible post exists, it stays put
  and preserves the page's discovery return context. Safety and indexing state
  do not affect eligibility. If there are no eligible memes, it shows a small
  inline message instead of navigating (ADRs 0014, 0045, and 0053).

- The web navbar is sticky on desktop. Below 640px it slides out on downward
  scrolling and returns on upward scrolling, with small movement thresholds to
  avoid jitter. It stays visible near the top, while search/menu or keyboard
  focus is active, and after route or responsive-breakpoint changes. Hiding uses
  a transform without collapsing layout space; reduced-motion viewers receive
  the same behavior without animation. Scroll work is passive and frame-batched.
- Mobile web browsing prioritizes the feed at the 427 × 949 CSS-pixel reference
  viewport. The signed-in header shows branding, a flexible search field,
  a direct **Upload** icon, and a hamburger menu button on one row. The hamburger has the accessible
  name “Menu” and a 44px touch target. Random is inside this menu for all
  visitors, with its keyboard shortcut unchanged. Mobile search suggestions span the header
  width rather than the narrow input. Signed-out viewers find Sign in
  to post inside the same menu. Create is in the hamburger menu on mobile;
  desktop has direct text links for Create and Upload. The homepage includes
  the visible “Latest memes” heading at every width, with no separate ordering
  label, tagline, or inline filter row. Loading and loaded homepages
  share the same heading and post geometry.
- For signed-in viewers, the menu also contains My posts, Settings and Sign out, plus Reports and Users
  only for admins. The menu groups Upload meme, Create meme and Random before
  My posts, Settings, Users and Reports, omitting inapplicable or desktop-direct
  entries. House rules and Sign out follow, with Sign out separated from routine
  actions. Confirmed sign-out replaces the current entry with a fresh guest
  homepage. Keyboard order matches the visual order. Guests see Sign in above Random.
  My posts links directly to the viewer's profile. Narrower
  layouts may wrap navigation rather than overflow the page. The disclosure uses
  native popover dismissal with Escape/outside interaction and ordinary
  keyboard-accessible links, not a custom ARIA menu. Moving keyboard focus
  outside both the menu and its toggle closes the menu.

### Sharing

- On a selected post or in detail, `Y` copies the image or falls back to its
  media URL. Post footers have no copy button. `Shift+Y` always requests the direct media URL, even for
  still images. Both keep focus in place on success. Native Ctrl+C and Cmd+C
  still copy the browser selection.
- On feeds and detail pages, `Y` copies still-image pixels to the clipboard when browser
  permissions and image access permit it. PNG is copied directly; other still
  formats are converted to PNG. GIFs/videos, unsupported image clipboard APIs,
  and image-fetch/conversion/write failures fall back to copying the absolute
  media resource URL (the same `/media/…` URL used for playback, including its
  version query), never a post or unfurl URL. Copying does not open the native
  share sheet. Feedback distinguishes “Image copied”, “Link copied”, and
  “Couldn’t copy”; denied clipboard access is reported, not claimed successful.
  When the browser also refuses the link write, a dialog selects the authorized media URL for
  manual copying; Done or Escape returns to the trigger.
  Repeated copy shortcuts are ignored while the same media is being copied. Departure or a changed media
  identity cancels pending preparation and prevents subsequent fallback writes
  or stale feedback; a clipboard write already submitted cannot be revoked.
  Direct resource links retain existing access restrictions and do not grant
  public access to protected media. No auth tokens are added to copied links.
- Pasting a meme link into Discord, Slack, WhatsApp, or Twitter unfurls it: a
  public, ready meme shows its title and image (video memes show title only,
  no thumbnail); every other case (Hidden, not-yet-ready, deleted, or an
  unknown id) unfurls with a generic "The Board" title and no image, never
  revealing whether the meme exists — the same not-found rule the detail page
  itself follows.
- Share links use the app origin. The Worker serves preview metadata only for
  public, ready posts. Provider-owned legacy origins do not automatically
  forward to the current app.

### Interaction

- Voting is not supported: there are no reaction buttons, vote counts or
  sign-in-to-react prompts. Legacy Top links and `sort: "top"` API arguments use
  chronological ordering.
- The signed-out navigation presents “Sign in to post” as the primary account
  action, making the creation path explicit from every screen.
- Reporting requires authentication. Every non-owner meme card, including the
  shared detail-page card, exposes a visible Report action. For guests it starts
  sign-in, returns them to the same browsing location, and reopens the report
  form; signed-in users open the form in place. A user selects a reason (spam,
  harassment, hate speech, illegal content, or other), may add details, and gets
  an inline “Report submitted” confirmation without leaving the page.
  In Blood, report failures keep the reason and draft visible for retry.
  An active report form hides unrelated moderation commands. Until resolution,
  only the reporter sees “Report submitted” in place of Report, even after a
  reload. R cannot reopen the form. Other permitted commands remain available.
- A meme can be reported while it is ready and visible to the
  caller. Authenticated users can therefore interact with both Public and
  Hidden memes; a report on a deleted or non-ready meme is rejected with
  the same conflict response (HTTP 409) without creating a report.
- A user can hold at most one open report per meme; a second report while the
  first is still open is rejected. They may report again once that report is
  resolved or dismissed.

### Ownership

- Authenticated users can upload memes as Public or Signed-in only; Public is
  the default. Choosing Signed-in only at upload is irreversible.
- **Upload one with details** saves the selected file, title, raw tags and visibility
  in browser-local storage, one draft per signed-in account and backend deployment.
  It restores before editing. Sign-out hides the draft without deleting it;
  returning to the same account restores it. The UI explains that the app doesn't
  encrypt, sync or back up these bytes. Anyone with access to the browser
  profile or site storage may be able to read them.
  Confirmed discard and successful publishing clear the editor copy. Clearing
  retains a revision marker so stale windows cannot resurrect a discarded draft.
  Conflicting windows cannot silently overwrite a saved draft; reload requires
  confirmation because it drops unsaved local edits.
  Save/restore errors are visible and block editing/publication until resolved.
  Wait for **Draft saved** before closing or sharing again: uncommitted edits can
  still be lost if Android kills the page; browser eviction/site-data clearing can
  also remove saved drafts. The browser exit warning covers pending/failed saves,
  not already-saved drafts. Uploading blocks in-app route changes. A local cleanup
  failure after publishing must report publication success and offer local storage
  retry, never retry publication automatically. If a different window has
  already saved a newer revision, preserve it and offer confirmed reload
  instead of retrying stale cleanup. This is not an exactly-once or
  background upload queue. Discard also resets the file picker. After a successful
  upload, **View meme** links to the newly published meme's detail page, not the
  feed. This remains an explicit link, not automatic navigation, and stays available
  even when local draft cleanup needs retrying.
- Creator compositions remain memory-only, retaining their base image, captions,
  inserted images, layer geometry and selection, publish metadata and template
  options across route detours. Discard, full publishing success and sign-out
  clear them and release local image URLs. Reload/closure warns where supported;
  publishing blocks route changes. Upload drafts never store creator compositions.
  Discarding a URL-selected template also clears that launch intent; the still-
  visible URL must not relaunch the discarded base while navigation commits.
- Authenticated users can edit metadata for their own memes and irreversibly
  hide their own Public memes.
- A meme's detail page makes completed indexed content and limited provenance
  available to every viewer who can open the meme. A video's transcript is the
  first-class playback aid described under Discovery; the remaining description,
  OCR text, AI Tags, Safety Flag, and provenance stay behind one collapsed
  indexed-context disclosure. Its owner can expand that disclosure and correct
  OCR text, literal description, transcript, and AI Tags inline; search updates
  atomically. The Safety Flag and provider/model provenance are read-only.
- Authenticated users can delete their own memes. Delete asks for confirmation
  through a native in-app modal, never a browser `confirm()`. Confirmations open
  on Cancel so an accidental Enter is safe. Tab to the affirmative action and
  press Enter to commit; Escape cancels. The background is inert. Closing
  returns focus to the trigger when present, or to the available Undo action. Held/repeated Enter, IME composition and
  modified Enter do not activate dialog actions. Dismissal and both actions are
  disabled while the operation is busy. Informational dialogs such as the
  keyboard-shortcut reference focus Close, so Enter or Escape dismisses them.
- A deleted meme is immediately hidden everywhere (feed, profile, search,
  detail) but stays restorable for a fixed undo window (currently 24 hours)
  before its media is permanently reclaimed. The owner can undo a delete from
  the confirmation toast shown right after deleting. Blood keeps the notice
  for eight seconds of unattended time. Mouse hover, a held press and deliberate
  keyboard focus pause its countdown. The notice is independent of the server retention
  window. Deleting from a detail
  page replaces that now-unavailable route with its discovery origin (or the
  homepage); during a Random session it instead replaces the route with another
  eligible random meme, preserving the session and its Previous history.
  Permanent moderator deletion from detail uses the same route-owned handoff,
  but never offers Undo. Random falls back to the discovery origin (or homepage)
  if no replacement is available or discovery fails. Navigation, editing, and
  further deletion are locked during deletion; a disappearing live card shows
  deletion progress rather than a premature not-found message. Completion of an
  older deletion never redirects a newer route. Failed deletion reports an error
  without navigating away.
- Owners use **Edit details** to change the title or comma-separated tags
  without changing the post's image, audience, or link. The dialog keeps the
  draft on failed saves, disables saving unchanged details, asks before
  discarding changes inside the editor, and confirms a successful save on the card.
  **Keep editing** restores the last text field, including its cursor and Undo history.
  The backdrop does not dismiss the editor, so a text selection can end outside it.
  A save updates only changed fields. If a changed field was also edited elsewhere,
  the owner chooses independently for each conflicting field whether to keep
  their edit or use the latest value. Uncontested edits are preserved. Nothing
  is written until the owner saves again. Equivalent tag edits (such as casing or duplicates)
  don’t enable Save. Double quotes keep a comma inside one tag (`"berlin, germany"`);
  use two quotes for a literal double quote inside a quoted tag. Opening an
  editor on an older feed card waits for the current
  authorized post rather than using the card’s snapshot. The card follows that post’s
  updated data without restarting pagination.
- Owners can use **Edit image** on a ready still-image post to crop its media
  in place. Admin status alone does not grant this permission. GIFs and videos
  are excluded. The web editor supports a draggable/keyboard-adjustable crop,
  freeform or square/4:3/16:9/9:16 ratios, a reset control, and a local PNG review.
  Tall images fit the crop workspace by default. **Zoom in** gives small
  selections more room for their handles. Scroll outside the selection or turn
  on **Pan view** to scroll anywhere without moving it. Turn Pan view off to
  adjust the selection. In Pan view, keyboard focus can reach the scrollable
  workspace but skips the locked crop controls. Zoom stays relative to the
  fitted size when the viewport changes, indicates when the zoom limit is
  reached, and **Fit image** returns to the overview. Zooming, panning, and
  fitting do not change the selected source pixels. The zoomed
  workspace follows a focused selection or handle during arrow-key adjustments.
  If the whole workspace is inside the selection, it reveals a crop edge so the
  movement is visible. Pointer drags do not trigger this scrolling. The side
  handles resize with Left/Right; a readout reports the size and top-left
  offset in source pixels after an adjustment. Shrinking stops at a nonempty
  selection so the same handle can enlarge it again. Left and top keyboard
  handles keep the opposite edge fixed even at the minimum. Alt+Left/Right stay
  available as browser shortcuts. Before drawing a preview, the editor checks the source
  bytes for a still JPEG, PNG, WebP, AVIF, standalone BMP, or verified static
  SVG. The SVG path supports self-contained UTF-8 artwork using presentation
  attributes and a stable viewport: a valid `viewBox` without relative dimensions,
  or fixed width and height. It rejects other encodings rather than changing text,
  and excludes animation, stylesheets, scripts, and external or embedded content. An older ready post with animated image bytes cannot
  reach Save crop. During preview preparation, Tab skips the locked selection;
  Cancel and Escape stay available and navigation is not blocked. If the
  source read times out, the editor keeps the selection and allows another try.
  **Crop by coordinates** lets owners enter a rectangle without dragging. Left,
  top, width and height are whole source pixels; **Apply coordinates** checks
  the image bounds, explains invalid values at the affected fields, and switches
  to Freeform. Applying coordinates reveals the selection within a zoomed
  workspace without moving focus. Collapsing the fields keeps unapplied values
  and shows how to reopen them. Until those values are applied or reset, the
  visual selection is read-only and Review crop is unavailable. Both inputs in a conflicting pair describe how to fix it.
  Clicking the selection focuses it for keyboard moves; using a resize handle
  or border focuses the matching handle for keyboard resizes. The minimum
  crop dimension is one source pixel at every zoom level. Review, coordinate
  entry, and workspace mode changes wait until the active drag ends. Moving a
  selection preserves its pixel dimensions and never moves the export opposite
  the input. Moving or resizing flush with the image includes its edge pixels.
  Resizing preserves any anchored
  pixel edge, including after a move. Small resize steps accumulate even when
  interleaved with moves, and small moves accumulate when resizing. Undoing an
  unconstrained sequence of moves and resizes restores the same source pixels.
  Preset corner drags and keys maintain the aspect ratio before pixel rounding and keep
  the opposite corner anchored. An outward resize cannot shrink the crop, and reversing an
  unconstrained resize restores the same source pixels. The outline, unshaded
  region, readout, coordinates, and exported PNG use the same whole-pixel
  rectangle. While either editor is open, wheel and touch input cannot scroll
  the feed or detail page behind it. The editor remains scrollable. The outline
  is static when reduced motion is requested. Tiny crops
  are enlarged in review without
  changing output pixels.
  Touch drags inside the editor never swipe to another post. Only the contact
  that starts a crop drag can move or end it. Board shortcuts
  pause while an edit dialog is open, including during pending or failed saves.
  Opening either editor cancels an active swipe and pending Next or Random
  navigation immediately. The **E** shortcut can open Edit details while Next
  waits. Closing the editor returns focus to the current card action, even if
  the layout changed, and scrolls it into view only when outside the viewport
  or covered by the sticky header. After a crop save the board checks again
  once the new image lays out, without moving the page if focus moved elsewhere.
  At all widths the actions menu opens on the side of its button with more usable
  space and scrolls only if the commands don’t fit. Scrolling the page closes
  the menu so actions never float over another post. Scrolling inside the
  menu leaves it open. A viewport resize repositions
  the open menu without losing form focus or text. Editor focus returns to the
  overflow trigger.
  Browser Back within the board asks before discarding dirty details and stays on
  the post while awaiting save confirmation. After 30 seconds without a reply,
  either editor reports **Save not confirmed** and lets the owner close or leave
  to check the post. In crop review, **View post** opens the current post in a
  separate tab and keeps the submitted crop available for retry. An older image
  can still change if the write finishes late. **Retry save**
  resubmits the same change; the details draft stays read-only until confirmed
  or a conflict is reported. If Back overlaps a successful save,
  the editor stays open until the post URL is restored, then reports success so
  the next Back navigates normally. Repeated Back presses while an edit is
  protected do not skip entries; discarding follows the first requested
  destination. Reload and leaving the site use the
  browser's native warning where supported; drafts are not persisted.
  A source-load error can be retried in place. No upload or post change occurs
  until explicit **Save crop** confirmation; focus starts on the review heading,
  not the Save button. The backdrop does not dismiss the crop editor. During
  pre-submit upload, **Cancel upload** or Escape stops the attempt and keeps
  the preview; browser navigation can leave. A timed-out or failed upload also
  leaves the post unchanged and allows retry or adjustment. Once replacement
  is submitted, the same bounded confirmation lock applies.
  The output is capped at 16 megapixels and the existing image upload byte limit.
  Saving preserves the post ID/URL, creation timestamp, author, title, user tags,
  visibility and reports. It replaces the image without an
  edit Undo/version history; the confirmation states this clearly. Reports remain
  attached to the post, not an archived copy of its previous pixels.
  A concurrent crop or deletion invalidates stale saves. After a competing crop,
  close the rejected editor and wait for the updated image before reopening it.
  If the board explicitly rejects an uploaded crop, the owner can adjust it or
  retry with a fresh upload.
  If the result is uncertain, focus goes to **View post**. **Retry save**
  keeps the recovery controls in place and reuses the same upload. **Close**
  dismisses the editor without undoing a replacement that may have already
  applied. Failed or abandoned uploads are reclaimed by storage cleanup; a
  retired upload cannot be applied even if its metadata reappears. Old
  media is never deleted directly by the edit: the sweep retains it if another
  meme or template still claims it.
  Exact-media membership and audience representatives update atomically, while
  immutable upload provenance remains intact. The historical duplicate warning
  only appears while both posts still have matching hashes. Old indexed content,
  AI tags, Safety Flags and the previous fingerprint clear immediately. Stale
  indexing jobs cannot overwrite the new revision. The post stays ready under
  its existing audience rules. Production does not run AI re-indexing. This
  replacement uses the existing per-owner edit rate limit (ADR 0066). If the
  save is acknowledged before the live image updates, the card shows that it is
  refreshing and prevents opening another crop on the stale source.
- Scheduled maintenance checks retired media against current post, template,
  undo and upload claims before deletion. Failed deletions can be retried.
  Production does not scan the whole bucket for orphans. See the
  [storage maintenance rules](../board-blood/README.md#storage-maintenance).
- Users can edit their profile display name in settings. Google supplies the
  profile picture at sign-in; the board does not store an email address.

### Meme creator and templates

- Signed-in users can make a meme in-app at `/create` (linked from the nav and
  from the template picker); guests are sent to sign in, the same as uploading.
- Start by choosing a Template from the library, picking a local file or
  pasting an image into the empty creator. A sign-in detour preserves a
  template link. Both base images and inserted images must be still JPEG,
  PNG or WebP; animated PNG and WebP, GIFs and videos are not supported.
- While editing a base image, **Add image** opens a file picker. Pasting an
  image (Ctrl+V or Cmd+V) outside a text field adds it without replacing the
  base. The creator takes only the first image and leaves handled pastes,
  text editors, dialogs and open modals alone.
- Images can be used with or without captions. New layers appear on top of
  earlier ones. Each inserted image can be selected, moved, resized without
  stretching, or removed independently.
- Captions are free-positioned text boxes: add several, drag each anywhere, and
  resize a box to scale its font. Add top + bottom creates two positioned
  captions without replacing existing text; individual captions can be duplicated
  with their styling or horizontally centered. The default remains classic
  white text with black outline in bundled Anton, with controls for text/outline
  color, left/center/right alignment and uppercase versus original letter case.
  Rotation, crop, a sticker library, drawing and animated output remain out of scope.
- A scrollable layer selector with positional caption labels and image thumbnails,
  a sticky composition preview, caption textarea and native position/size fields support
  keyboard editing without dragging. Position and size changes apply
  on Enter or leaving the field, not while a number is being typed. Empty or
  invalid entries restore the previous value. Valid numbers round to whole
  pixels and stay within the image bounds. Starting
  a drag uses the newly committed position and size. Preview and export draw
  images and captions with the same canvas renderer after the bundled fonts finish
  loading. Resizing the viewport rescales the preview without changing
  natural-image coordinates. The preview fits the screen without cropping tall
  images. The selected layer shows a resize handle only where its touch
  target leaves the selected and neighboring layers movable. The size
  fields remain available even when the handle is hidden.
  Moving/updating a caption accounts for its wrapped height when clamping its
  position. Discard and Change image require
  confirmation before clearing the composition and publishing details.
- "Copy image" copies the finished meme to the clipboard (as a PNG), and
  "Download PNG" saves a full-resolution PNG without clipboard permissions or
  publishing. The creator points users to PNG download if clipboard copy fails.
  Exports snapshot the composition before encoding; downloads release their
  temporary URL and suppress stale completions after leaving/changing the base.
  Copy/download/publish controls wait for image/font readiness. Publishing has
  a separate details step that previews the finished meme without editing
  controls. Returning to the composition keeps the entered metadata.
  Publishing re-encodes the image and goes through the exact same
  title/tags/visibility form and pipeline as a normal upload — a created meme is
  indistinguishable from an uploaded one (no provenance, no remix; see ADR
  0020). After submission is accepted, the result shows publication progress
  (including optimization if applicable). The detail link appears only when
  the board reports that the meme is ready. After acceptance, Back returns
  to an empty creator rather than reopening the published Template. A late
  receipt does not override a new Template selection.
- A Template is a reusable base image in a shared library, distinct from a meme:
  it has no feed presence, and is always public. Any signed-in user
  can contribute one by opting in — a "save this image as a template" checkbox
  with a required name — while publishing a meme from a picked or pasted
  local image. Only the original base is saved as a Template. Inserted images
  and captions are part of the finished meme, not the public Template.
- The library launches empty (no seeded classics) and is browsed as a
  newest-first grid with name search. Blood groups reporting and authorized
  deletion in a Template actions popover, so an expanded form does not
  displace adjacent templates. There are no tags, categories, or
  popularity ranking in v1 (a created meme is never linked back to its base, so
  usage can't be ranked).
- Templates reuse the meme lifecycle: an owner can delete their own Template
  with the standard undo window, an admin can remove any Template (also with
  undo), any signed-in user can report a Template, and its media is reclaimed on
  the same delayed schedule as a meme's.
- A meme publish and a Template save are independent outcomes: the creator
  reports success or failure for each separately. If the meme was accepted and
  the Template failed, retry or skip the Template without editing or resubmitting
  the meme. If the Template was saved but the meme failed, retrying does not
  resave the Template. If the meme file upload fails before submission, the draft stays editable in
  review with **Retry publish** and **Back to composition**. Once a submission may have reached the board, retry
  first reuses the staged file and its metadata, and resolves to the original
  record if accepted. If the board confirms the staged file is missing, retry
  uploads the original snapshot under the same submission ID. Discarding the
  in-memory draft never retracts already accepted work.

## Visibility, lifecycle, and moderation

- Visibility and lifecycle are separate concepts. Lifecycle says whether a meme
  is draft, processing, ready, failed, or deleted. Visibility says which audience
  may see a ready meme.
- Visibility has two values: Public and Hidden. Guests see Public ready memes;
  every authenticated user sees Public and Hidden ready memes. Owners receive no
  special audience exception.
- Authors choose Public or Signed-in only when uploading; Public is the default.
  Authors and admins can hide a Public meme. Hiding is irreversible, and no
  mutation republishes a Hidden meme.
- Legacy stored `private` visibility is a compatibility alias for Hidden,
  including signed-in access and guest denial. It is never a new-write option or
  an API read value. The offline converter normalizes this alias on import.
- Safety Flags and Meme Index availability do not affect access. A flag can
  surface a Public meme for admin inspection, but never creates a report or
  automatically changes the post.
- Detail, feed, profile, search, Random, continuation, unfurl, and
  reporting all apply the same audience and ready-lifecycle rule. Denied detail
  and unfurl reads remain opaque and never reveal whether a meme exists.
- Admins can hide a meme when signed-in access remains acceptable or delete it
  when it must disappear for everyone. Moderator deletion is final and cannot be
  undone by the author. Owner deletion remains separately undoable for 24 hours.
- When enabled, AI indexing runs after publish. It retries twice after the first failed
  attempt, then parks the Meme Index as failed for an admin to re-run; failure
  does not alter the meme's audience.
- Post headers group the title and author/time attribution without a media-format
  badge. Links use contrast rather than hover or focus underlines; the detail title
  is plain text. Signed-in viewers also see the audience indicator. At every width,
  the title (if present), author and age share one row when they fit and wrap
  without truncation. The audience icon and a trailing 18px three-dot icon
  with a 44px button sit on the right when available. Tags appear below media
  only when present. Editing, reporting, visibility and destructive commands
  stay in this menu, including both deletion actions for owner-admins. When there is too
  little room above or below the trigger, the Blood menu can overlap it to keep
  the expanded report and moderation actions visible. The shortcuts dialog
  scrolls the key list separately from its heading and Close button.
  The same command instances stay mounted across breakpoint changes, preserving
  pending operations and confirmations. Card forms, confirmations and action
  feedback are scoped to the meme ID: navigating to another meme closes editing
  and discards unsaved card edits. Live updates to the same
  meme retain the current draft; no edit is automatically submitted on departure. Author profile links use the mint link color, distinct from the muted
  timestamp, and brighten on hover. Report, owner Edit details/Hide/Delete and moderator Hide/Remove permanently
  are inside a native popover at all widths with Escape/outside dismissal. Permissions and
  confirmations remain unchanged; permanent removal is separated and destructive.
  Long attribution wraps rather than displacing card controls. Action failures remain
  visible outside the closed menu.
- Admins can act from a meme card's overflow menu or through an open report in `/admin`.
  A meme report can be resolved by hiding, deleting, or dismissing. A Template
  report retains remove or dismiss. Resolving is final; there is no reopen path.
  Reports appear oldest first with the reporter’s display name, target title and
  media preview. A review decision records the moderator and resolves only the
  selected report. Hiding a post outside review does not close reports. While a
  post or template is deleted it leaves review; undo restores outstanding reports.
- `/admin` is admin-only; every other viewer (guest or signed-in non-admin)
  gets the same not-found treatment as any other hidden route.
- The Review queue (`/admin`) contains Reports (selected by default), Indexing
  failures, Duplicate suggestions and Safety flags. Both `?tab=indexing` and
  `?tab=failures` open Indexing failures. Every tab requires admin
  authorization on the server.
- **Safety flags** (`/admin?tab=safety`) lists ready Public memes whose current
  Safety Flag is positive, newest posts first. The signal means “wouldn't post
  in a work channel,” not a confirmed violation. A missing flag, an indexing
  failure or a user report alone is not enough. Include each qualifying post,
  even when the feed groups identical media.
- Admins can inspect a post and return to Safety flags or use the usual card
  actions to hide or remove it. Loaded pages update as posts become ineligible,
  including when hidden, deleted or reindexed without a flag. Merely viewing
  the list changes nothing; it has no separate dismissal or resolution state.

## House rules

- Users must only post content they have the right to share.
- Illegal content, harassment, and hate speech are not allowed.
- Don't spam the feed with duplicate or repeated posts.
- Admin hide and deletion decisions are final within the product surface.
- The `/about` page is the canonical place these rules are presented to users.
- House-rule enforcement remains manual through admin hide/delete commands and
  reports. AI Safety Flags are not policy verdicts, access gates, or automatic
  moderation.

## Duplicate detection

- Exact duplicate detection compares verified SHA-256 digests of the source
  bytes. A match does not block publishing or require AI inference. A crop
  changes which bytes determine group membership.
- The author and admins can see a duplicate warning linking to the earliest
  visible ready match. The warning never automatically hides a post.
- Posts with the same verified bytes belong to one durable Exact-media group.
  The board-wide feed, Random, and horizontal feed continuation
  show only the earliest ready representative available to that audience.
  Public and signed-in representatives are independent, so a Hidden original
  never suppresses a Public copy for guests. Search collapses matching posts to
  one result while retaining the best-ranked matching post as its presentation.
- The board groups posts by digest at read time. Posts without a digest
  remain individually discoverable; there is no separate group backfill.
- Grouped cards link to the post detail's paginated alternate-post attribution. Alternate posts retain their own author, metadata, visibility,
  lifecycle, direct URL, reporting, and moderation controls. Creator profiles remain post-specific so each creator's authorship
  is not erased.
- Perceptual matching uses fingerprints to suggest visually
  similar newly optimized posts. Still images are compared to still images;
  GIFs and videos can match across formats when several frames match in order
  and durations are comparable. When both indexes have caption text and the
  text differs, the pair is not suggested. Suggestions are admin-only and never
  change visibility, group posts, or remove media. The Duplicate suggestions
  tab shows compact feed cards with visibility labels and the usual post actions,
  including confirmed moderator removal. Compare posts side by side on wide
  screens or stacked on narrow screens. Each comparison states whether indexed
  captions match or comparison is unavailable. Admins compare captions and
  audio before acting. Removed posts drop out across all loaded pages.
  Back from an opened post returns to the Duplicate suggestions tab. An operator
  can explicitly backfill existing posts; it
  is not automatic and does not edit any post or re-run its AI index.

## Supported clients and native retirement

- The web SPA, including its Android/Chromium PWA share receiver, is the supported
  client. The native Android application and its build/test/release pipeline are
  retired ([ADR 0073](adr/0073-retire-native-android.md)). See the
  [existing installation guidance](android-retirement.md) before uninstalling.
- Browser tests do not certify Android installation or share-sheet handoff.
  Follow the [device checklist](pwa-sharing.md#device-verification).
- Google sign-in uses the HTTPS app callback, not a native return scheme.

## Development operations

- Use `pnpm dev` with disposable, synthetic data on loopback. Production
  credentials and exports are not local test fixtures.
- Client-side route changes dispose view-owned subscriptions, observers, event
  listeners and pending work. Repeated browsing must not leak these resources
  or let a previous route's asynchronous completion replace current content.

## Production operations

- Serve the app, share target and OAuth callback on one stable HTTPS origin.
- The public gateway forwards requests to a private Blood Worker. Static
  assets, OAuth, API and authorized media share one origin. D1 holds users,
  sessions, content and access rules. R2 has no public hostname. Staging and
  legacy storage are separate. See [operations](../board-blood/cutover.md).
- Guests can browse public content. Publishing and Hidden media require
  sign-in. The Worker checks access on GET and HEAD; unavailable and denied
  media both return 404. Range requests support suffix and open-ended forms.
  Revalidate media before cache reuse. Hidden cannot revoke bytes already
  downloaded. Keep the PWA script, manifest and icons publicly reachable.
- Uploads use a queue and private native processor. Scheduled maintenance
  recovers processing, compares fingerprints and reclaims retired media.
  Existing indexed content remains searchable; new AI inference is disabled.
  Monitor storage, queue and container usage; included allowances are not caps.

## Media requirements

- Media optimization is required before ordinary interactive publish.
  With immediate processing enabled, accepting an upload or retry requests
  processing without waiting for the next scheduled check. The timer still
  recovers queued work. Acceptance does not guarantee immediate completion.
- If optimization fails, the upload stays unpublished. The owner can retry
  processing the original without another transfer. Successfully optimized
  files in the same batch publish independently. While the upload list is
  visible, each processing receipt should update to a post link or a retry
  path without requiring navigation, a page reload or another upload.
- The optimizer saves and verifies a separate delivery object, then queues
  deletion of the staged original when the post is published. The original-byte
  hash remains for duplicate detection. Optional AI indexing never gates access.
  Production enables the optimizer and the upload queue.
- Optimizer-enabled uploads accept JPEG, PNG, still WebP, GIF, MP4, MOV, and
  WebM. Video clips may be up to three minutes. The optimizer preserves GIF
  animation and video audio; compatible video can be repackaged without a full
  re-encode. The upload form rejects unsupported formats before transfer.
- The [offline corpus importer](../board-blood/README.md#offline-backup-corpus)
  validates already-optimized files and preserves their bytes. It creates Public
  posts for the earliest joined current admin. This is not a general restore:
  the [snapshot converter](../board-blood/README.md#offline-conversion) preserves
  authorship and audience.
- Input limits are 10 MiB for still images, 25 MiB for GIFs and 100 MiB for
  videos. The video optimizer targets roughly 25 MiB when practical.

## Permissions

- Guests can browse Public ready memes. Authenticated users can browse Public
  and Hidden ready memes.
- Users can interact with every ready meme in their audience through reporting, and manage their own content.
- The first registered user becomes admin automatically.
- Admins can irreversibly hide or finally delete any meme, inline or while
  resolving a report. They can also remove any Template from the library (a
  soft delete with the standard undo window), inline or via a report.
- Admins can promote any user to admin, and demote an admin back to a regular
  user, from the user role management surface (`/admin/users`). The roster
  and role confirmation show the existing profile ID to distinguish people
  with identical display names without collecting email addresses.
- The last remaining admin can't be demoted — enforced server-side, not just
  hidden in the UI — so the product can never end up with zero admins able to
  grant admin to anyone else.

## Rate limiting

- Meme uploads have no per-user rate limit. Bursts are expected: the optimizer
  can process several uploads together. This includes memes made in the Creator.
- Saving a Template is separate (10 saves/hour per user). Meme edits allow
  30/hour per user. See [ADR 0076](adr/0076-meme-upload-bursts.md).
- Hitting a limit does not lose the user's input: the form/action stays in
  place and shows a friendly "try again in Xs" message rather than a raw
  error.
- Deleting, reporting, and admin moderation are not rate-limited today.

## Design principles

- Keep posts visually dominant. Use a single feed column and compact controls.
- Keep the interface bold, high-contrast, and slightly cyberpunk while staying usable.
- Shared muted text meets 4.5:1 contrast on page and panel backgrounds. Post
  management and sharing controls have at least 44px targets and visible keyboard
  focus; moderator deletion is labeled "Remove permanently" to distinguish it
  from undoable owner deletion.
- Serve the Inter and Space Mono brand typography from first-party app assets so
  privacy controls or third-party network failures do not change the experience.
- Prefer interfaces that make the product feel real and content-rich.
- Avoid showing removed concepts such as a `special` tier.

## Non-goals

- No `special` tier.
- No unified admin dashboard as a primary product surface — admin
  capabilities live in small, purpose-specific routes: the `/admin` review
  queue and `/admin/users` for role management,
  rather than one general-purpose admin console.
- No comments, reposts, bookmarks, or social-graph features as core requirements.
- No managed video streaming service as part of the core product.
- No groups or community segmentation requirements.

## Resolved product questions

- Sign-in prompts are contextual and actionable: the guest navigation offers
  “Sign in to post” and Report starts sign-in when needed. Voting and its former
  “Sign in to react” prompt are retired (ADR 0065).
- How much of search belongs in the first browse experience: text search is a
  single relevance mode over searchable meme content, while selecting only a
  media type is a reverse-chronological browse path. Tag browsing remains
  relevance-ordered, not chronological. Initially resolved as search-only in
  ADR 0010; queryless media browsing superseded that constraint in ADR 0031.
- The admin Review queue separates actionable reports and indexing failures
  from advisory lists of public Safety Flags and duplicate suggestions. The
  latter do not create reports or require a resolution (ADRs 0018 and 0077).

## Phone shares and Quick upload

Manual Quick upload opens with a multi-file picker, a separate **Upload with
details** disclosure for a single saved draft and a direct link to Create.
The disclosure opens automatically for a saved draft or restoration error.
**Local storage and privacy** explains the limits of browser-only storage.
Tags become removable chips on comma or Enter, respecting quoted commas. A
bulk audience choice is highlighted only when the adjustable items agree. The
publish action stays in view for multi-file queues.
On the creator page, an empty template library offers guidance instead of a
search form. A search with no matches keeps its form and offers a reset.

On supported Android/Chromium installations, sharing images, GIFs or videos
to The Board opens **Quick upload** with just those files ready for review.
A guest signs in and returns to the same selection. One file and many files
follow the same path. There is no separate inbox step or automatic post.
Keep the manual queue, details editor and unrelated processing results off
this screen. Returning to manual upload preserves the existing editor draft.
If the phone receiver is inactive, the server returns a plain-text 503
asking the user to open The Board and share again. It never processes the
files as an upload.

The local receiver commits all files before redirecting to
`/upload?share=<local-id>` (one file) or `/upload?shared=<local-batch-id>`
(multiple files). A missing or unreadable receipt must not select unrelated
files. Late reads must not replace another account's or route's selection.
A known receipt row whose stored file is missing or mismatched stays removable
without blocking readable siblings. Opening a pending review or returning to
manual upload preserves unrelated query parameters and the fragment.
Recover unfinished groups under **Pending phone shares** on the regular
upload page. As each submission succeeds, remove its local copy and release
the file from review without waiting for server-side optimization. A local
cleanup error leaves the accepted post link and a local cleanup retry
that never resubmits the file. When browser storage permits, an acceptance
marker keeps that file out of review across reloads and tabs until deletion
succeeds. Before each transfer, skip phone files already removed or accepted
in another window. This does not delete the original on the phone.

Outside a phone review, Quick upload is the first section at `/upload`. Its
file picker accepts one or more files. Signed-in desktop users can also drop
files on the feed, search, a meme detail page or the manual upload page when
no dialog is open. A drop opens or updates the review list without publishing
or changing the single-file draft. The drag cue explains when sign-in or a
transfer prevents adding files.
A guest drop does not read or retain files. Its notice offers **Sign in to upload**,
returns to the upload page, and explains that guests must choose or drop the
files again. If the guest is already on an upload handoff, signing in preserves
that URL. Use **Upload one with details** for tags or a persistent draft.

Quick upload supports a separate optional title and visibility for each meme,
including phone shares, file picks and drops. Choose **Public** (the default)
or **Signed-in only** for any file, or set the whole batch at once. Signed-in
only means all signed-in users, not just the author. Changing one file must
not change another, even if they have the same name.

Review, preview or remove files, then press **Publish** once. Show the ready
count and audience breakdown before submission. Each file becomes a separate
meme without tags. Unsupported files stay listed with an explanation and do
not block valid files. Transfers are sequential with per-file progress. Retry
a failed file with its original title and visibility locked, without resending
successes. When focus stays in the transfer, reveal a problem in the current
batch first, otherwise its receipt, not a past batch. Retrying one file follows
that file’s result without stealing focus if the reader moved elsewhere.
Keep the page open during transfer; optimization can finish later.

The manual upload list and each pending phone share's review settings stay in
tab memory while the same account browses. Sign-out, account change, reload
or tab close clears that memory, not the pending phone files. Recheck titles
and audiences when reopening a share in a new tab or after reload. Browsers
can warn before unloading unsubmitted manual files. This is not a background
upload queue.

Normal icon launch opens the feed. `/share-target` only receives multipart
shares. Tell users that anyone using the browser profile can access pending
originals. These are not backed up; browser eviction or clearing site data can
remove them. The Board limits incoming shares by bytes, not file count:
100 MB per share and 250 MB pending across all shares, plus the per-file
limits. Invalid, empty or oversized shares and storage failures must not leave
partial batches. These limits do not restrict upload frequency.

See [PWA sharing](pwa-sharing.md) for privacy, installation and physical Android
verification. Desktop browser tests do not certify Android delivery. There is
no private response caching, offline browsing guarantee or iOS share target.
