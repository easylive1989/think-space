import Lake
open Lake DSL

-- the Lean side of the files with a `//@` spec (docs/pdd-kit.md)
require LemmaScript from "../.pdd-kit/vendor/LemmaScript"

package thinkServer where
  packagesDir := "../.pdd-kit/vendor/LemmaScript/.lake/packages"

@[default_target]
lean_lib Domain where
  srcDir := "src/domain"
  roots := #[
    `«article-version-limits.types», `«article-version-limits.spec», `«article-version-limits.def», `«article-version-limits.proof»,
    `«folder-loop.spec», `«folder-loop.def», `«folder-loop.proof»,
    `«resent-files.spec», `«resent-files.def», `«resent-files.proof»,
    `«save-versions.types», `«save-versions.spec», `«save-versions.def», `«save-versions.proof»]
