import «viewer.def»

set_option velvet.semantics.termination "total"

prove_correct viewerOf by
  velvet_vcgen [viewerOf] with (expose_names; try finish)
  all_goals (cases owner <;> simp_all [Pure.viewerOf])

prove_correct canSeeSpace by
  velvet_vcgen [canSeeSpace] with (expose_names; try finish)
  all_goals (simp_all [Pure.canSeeSpace])

prove_correct canSeeArticle by
  velvet_vcgen [canSeeArticle] with (expose_names; try finish)
  all_goals (simp_all [Pure.canSeeArticle])

prove_correct canSeeEbook by
  velvet_vcgen [canSeeEbook] with (expose_names; try finish)
  all_goals (simp_all [Pure.canSeeEbook])

prove_correct canSeeHighlight by
  velvet_vcgen [canSeeHighlight] with (expose_names; try finish)
  all_goals (simp_all [Pure.canSeeHighlight])
