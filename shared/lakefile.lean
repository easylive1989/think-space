import Lake
open Lake DSL

-- the Lean side of the files with a `//@` spec (docs/pdd-kit.md)
require LemmaScript from "../.pdd-kit/vendor/LemmaScript"

package thinkShared where
  packagesDir := "../.pdd-kit/vendor/LemmaScript/.lake/packages"

@[default_target]
lean_lib Shared where
  srcDir := "src"
  roots := #[
    `«block-pick.types», `«block-pick.spec», `«block-pick.def», `«block-pick.proof»,
    `«mind-undo.spec», `«mind-undo.def», `«mind-undo.proof»,
    `«ways»,
    `«mind-declined.spec», `«mind-declined.def», `«mind-declined.proof»,
    `«mind-parents.spec», `«mind-parents.def», `«mind-parents.proof»]
