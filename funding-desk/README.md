# Warbucks funding desk

A standalone, single-browser application. Node 22.12+ and outbound HTTPS are required. No API keys or paid services.

```sh
cd funding-desk
npm ci
npm test
npm start
```

Open **http://localhost:8790**. `PORT` changes the port. The server binds to loopback; this isn't a multi-user service. `npm run build` rebuilds the client without restarting the server.

## Model assistance

The desk can send a plain-language request to an OpenAI-compatible chat model. By default it expects a local server at `http://127.0.0.1:11434/v1` with model `qwen2.5:3b`. Override with `WARBUCKS_MODEL_URL`, `WARBUCKS_MODEL`, and, for a remote HTTPS provider, `WARBUCKS_MODEL_KEY`.

On Discover, Saved, or Applications, choose **Ask**. In an application, use **Prepare drafts**. The model sees the request, the relevant profile facts, and the current listings or notice. It does not receive attached files. Ask searches the current page and filters, not the keyword box, and reads notices before ranking. A topic that appears only in the full notice can still be found. Search results open the real listing. Drafts stay unreviewed until you select them. Missing facts stay blank. A sponsor notice that restricts AI writing blocks model drafting. A stronger JSON model can be selected with `WARBUCKS_MODEL` and `WARBUCKS_MODEL_URL`. The quality of ranking and narrative drafts follows that model.

## From discovery to a reviewed packet

1. Open **Sources** to verify the last successful check for each database. Search the index by title, organization, summary, or ID. Filters for minimum award and deadline exclude unknown values. **Featured** rotates types, prioritizing listings with dates and amounts. A profile promotes keyword matches and direct scholarships for individuals. This is a relevance sort, not an eligibility determination.
2. Enter facts and complete sentences under **My profile**. For a budget, use one `Item: 123.45` per line in USD. Avoid account numbers, government IDs, and sensitive documents. No model or external service receives the profile.
3. Open a listing and check the **original notice**. Read who can apply, including geographic, institutional, and degree restrictions. A grant that funds scholarships may require an institution to apply. The desk flags some conflicts but cannot certify eligibility. Check closing time, time zone, and conditional deadlines with the sponsor.
4. **Start application** saves the notice as a snapshot. Confirm every detected checklist item against the current instructions, attachments, and portal, including any limits on assisted writing. A synopsis is not the complete application. Remove irrelevant items and use **Add requirements** for missed prompts or separate deliverables. **Add opportunity** starts a private or unindexed application from pasted instructions. One line per prompt works best.
5. Factual labels map to profile fields. For narratives the desk ranks your existing sentences by evidence category, prompt terms, and opportunity context, then selects complete sentences within detected limits. A suggestion isn't a finished essay. Edit for coherence, specificity, accuracy and voice. Missing evidence stays blank. **Prompt & limits** allows corrections. Manual edits and reviewed responses don't change when the profile changes.
6. Import one unsigned fillable PDF per application, or choose DOCX, PDF, TXT or budget CSV for individual drafts. PDF import only handles blank, visible, editable AcroForm text fields, not scans, signatures, XFA or complex controls. It rejects ambiguous field names. Native limits still apply when you edit a prompt. If text won’t fit or a glyph isn't supported, shorten it or complete the form manually. Inspect the exported layout and pagination.
7. Attach original proof or mark it provided separately. Review every item to unlock the ZIP. Export rechecks answers, limits and evidence references. It contains a checklist, responses, attached files and the filled form if present. The checklist is for you. The ZIP isn't necessarily an accepted upload format. Check for missing documents, prescribed filenames, templates, page limits, totals, and required signatures. Submit on the sponsor's site yourself; changing status in Warbucks only updates your tracker.

## Optional Chrome helper

On `chrome://extensions`, enable developer mode and **Load unpacked** → `funding-desk/companion`. No permanent site access is requested.

- Open the helper on the sponsor's HTTPS page and choose **Copy blank prompts**. In Warbucks, paste under **Add requirements → Detect from pasted lines**. The `[Web:n]` prefix records the maximum length (`-1` means unspecified). `[Web:80:5]` means 5–80 characters.
- Review the answers, expand **Fill a web form**, then **Copy reviewed answers**. Return to the same page, open the helper and paste. Verify the domain, select individual exact matches, and choose **Fill selected fields**. Clear your clipboard afterwards. The site may autosave immediately.
- This only handles unique labeled text, email, phone, URL and textarea controls in the active top-level page. Duplicate, nonempty, hidden, and read-only fields are skipped. Custom widgets, nested frames, unlabeled and multi-step forms may need manual entry. The helper does not click submit, persist answers or access accounts.

## Sources and retention

| Source | Scope |
| --- | --- |
| [Grants.gov](https://grants.gov/api/common/search2) | Posted US federal notices, paginated. [Details](https://grants.gov/api/common/fetchopportunity) include agency text, applicant categories and award ceiling when available. |
| [Scholarship America](https://scholarshipamerica.org/students/browse-scholarships/) | Open filter, paginated; award and requirement sections on individual listings. |
| [NSF](https://www.nsf.gov/rss) | Recent solicitations in the program announcements feed; merges matching federal solicitation numbers. |
| [Opportunities for Africans](https://www.opportunitiesforafricans.com/category/scholarships/feed/) | Latest scholarship feed, not the complete archive. Confirm with the underlying sponsor. |
| [California State Library, California Grants Portal Data](https://data.ca.gov/dataset/california-grants-portal) | Active grants in the daily export, excluding loans without a grant component. See **Sources** for retrieval date. |

The server refreshes each source at startup if stale and every six hours while running. **Refresh sources** requests another check (once per minute). A failed adapter retains its last good snapshot in `.cache/`, reports the failure and retries after five minutes. A merged notice is searchable under either source and ID.

Past known deadlines are excluded using the UTC calendar date. Dates at least 40 calendar years ahead are treated as possible placeholders. Multi-round NSF notices keep their schedule instead of advertising one date for every track. An unknown date is not a guarantee of open status. Application cards use the latest indexed deadline when available; the workspace keeps the original notice and flags schedule changes. Some amounts and requirements only become available when opening a listing. Search covers these public indexes, not paywalls or every database. To extend coverage, implement a trusted `list`/`detail` adapter following `sources.mjs`, register it with the catalog and test the source's real schema and failure modes.

Profile, bookmarks, and drafts use local storage; original files use IndexedDB (20 MB per file). They are **not encrypted or synced**. Use a trusted private browser, one editing tab and the same origin. Clearing site data deletes the workspace. Export before changing browsers. Delete unneeded applications and clear your profile through the UI. Keep sensitive evidence on the sponsor's secure portal.

If a save fails or another tab changed the workspace, copy unsaved answers before reloading. Edits in memory may not survive a reload. New attachments require a successful save, and detached originals are only removed after the updated draft is saved. Unreadable workspace data is left untouched.
