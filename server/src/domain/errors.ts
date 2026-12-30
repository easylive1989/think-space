export type DomainErrorCode =
  | "space_not_found" | "element_in_other_space" | "group_not_found"
  | "folder_not_found" | "folder_cycle" | "folder_not_empty" | "folder_order_changed"
  | "card_not_found" | "already_in_space" | "not_editable" | "invalid_change" | "empty_card"
  | "book_not_found" | "locator_mismatch"
  | "highlight_not_found" | "doc_not_found" | "invalid_highlight" | "highlight_locked"
  | "article_not_found" | "not_in_inbox" | "too_short" | "already_saved" | "invalid_source_url" | "html_article" | "pdf_article" | "not_html" | "no_api_key" | "invalid_key" | "too_long" | "mentions_changed"
  | "no_groq_key" | "no_openai_key" | "no_audio" | "has_transcript"
  | "already_subscribed"
  | "backup_off" | "backup_busy" | "export_busy" | "quota_exceeded" | "uploads_busy"
  | "bad_answer" | "invalid_model"
  | "ai_busy" | "job_not_found" | "thread_not_found" | "nothing_to_undo" | "offer_gone" | "invalid_choice" | "changed_since" | "proposal_not_found" | "proposal_closed" | "proposal_changed" | "proposal_waiting"
  | "invalid_month" | "no_such_article"
  | "no_such_book" | "book_linked"
  | "invalid_name" | "token_not_found"
  | "category_taken" | "category_order_changed" | "category_not_found"
  | "account_not_found" | "cannot_disable" | "invalid_quota" | "invalid_email" | "invalid_host" | "host_taken" | "email_taken"
  | "invite_not_found" | "primary_hosts_unset"
  | "wrong_board_kind" | "invalid_mind_map" | "invalid_loop_diagram"
  // AI 簡介: a prompt with nothing in it
  | "invalid_prompt"
  // the CLI's and the connector's highlights, found in a book's or an article's words
  | "no_book_file" | "article_in_inbox" | "quote_not_found" | "quote_spans_chapters"
  // 和 AI 一起回顧: a day with nothing to go over or not over yet, or not a day
  | "review_not_found" | "invalid_day";

/** a business rule refused the change; nothing was written */
export class DomainError extends Error {
  constructor(public code: DomainErrorCode, public elementId?: string) {
    super(code);
  }
}
