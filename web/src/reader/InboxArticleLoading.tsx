import { Loading } from "../ui/Loading";

/** an article of the inbox on its way: on the paper it will be on, which stays beside the side column */
export function InboxArticleLoading() {
  return (
    <div className="reader-page inbox-article">
      <div className="reader-paper"><main className="reader-main"><Loading /></main></div>
    </div>
  );
}
