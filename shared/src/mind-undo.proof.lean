import «mind-undo.def»

set_option velvet.semantics.termination "total"

prove_correct mindUndoKept by
  velvet_vcgen [mindUndoKept] with (expose_names; try finish)
  · exact ringsCut_start now back
  · exact roundOf_start _ _ _
  · obtain rfl : toLook = 0 := by
      simp only [Bool.and_eq_true, decide_eq_true_eq] at h_done_with
      omega
    exact ringsCut_done nodes now back out i require_1 invariant_2 invariant_3 invariant_4
  · exact onlyForOthers_start now back deletes out invariant_3
  · exact roundOf_start _ _ _
  · exact invariant_10.1
  · obtain rfl : toPass = 0 := by
      simp only [Bool.and_eq_true, decide_eq_true_eq] at h_done_with_1
      omega
    exact noneHangs_end nodes now back deletes out j require_1 invariant_9 invariant_12
  · exact invariant_10.2.1
  · exact invariant_10.2.2
  -- the second loop: one more left, for the node looked at
  iterate 2
    · exact toSettleIn_more _ _ _ _ (hangs_why nodes now back deletes out _ _ require_1 require_2 if_cond).1
        (hangs_why nodes now back deletes out _ _ require_1 require_2 if_cond).2.1
    · exact ringsDone_more now back out _ invariant_10
        (hangs_why nodes now back deletes out _ _ require_1 require_2 if_cond).2.2.1
    · have why := hangs_why nodes now back deletes out _ _ require_1 require_2 if_cond
      exact onlyForOthers_more now back deletes out nodes[j]! _ invariant_11 why.2.2.1 why.2.2.2.1
        (Option.some_get h_over).symm why.2.2.2.2
    · exact roundOf_start _ _ _
  -- or it is fine
  all_goals simp only [Bool.and_eq_true, decide_eq_true_eq] at h_loop
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ j toPass h_loop.2 h_loop.1 invariant_12
      (hangs_fine now back deletes out nodes[j]! _ (Option.some_get h_over).symm if_cond)
    rwa [ite_eq_left if_cond_1] at on
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ j toPass h_loop.2 h_loop.1 invariant_12
      (hangs_fine now back deletes out nodes[j]! _ (Option.some_get h_over).symm if_cond)
    rwa [ite_eq_right if_cond_1] at on
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ j toPass h_loop.2 h_loop.1 invariant_12 fun q _ up =>
      absurd (show Option.isSome _ = true from congrArg Option.isSome up) h_over
    rwa [ite_eq_left if_cond] at on
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ j toPass h_loop.2 h_loop.1 invariant_12 fun q _ up =>
      absurd (show Option.isSome _ = true from congrArg Option.isSome up) h_over
    rwa [ite_eq_right if_cond] at on
  -- the first loop
  · exact walkedUp_start _ _
  · exact bestOf_start now back out _ if_cond
  iterate 2
    · have b := invariant_7.1
      simp only [Bool.and_eq_true, Bool.not_eq_true'] at b
      exact toSettleIn_more _ _ _ _ (back_node nodes now back require_1 stays b.1) b.2
    · subst if_cond_1
      exact ringsCut_more nodes now back out _ _ stays pastTop steps require_1 invariant_3 if_cond invariant_6 invariant_7
    · exact roundOf_start _ _ _
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ i toLook h_loop.2 h_loop.1 invariant_4 fun _ ring =>
      if_cond_1 ((climbed_answer nodes now back out _ _ _ _ _ require_1 invariant_6 h_done_with).2 ring)
    rwa [ite_eq_left if_cond_2] at on
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ i toLook h_loop.2 h_loop.1 invariant_4 fun _ ring =>
      if_cond_1 ((climbed_answer nodes now back out _ _ _ _ _ require_1 invariant_6 h_done_with).2 ring)
    rwa [ite_eq_right if_cond_2] at on
  iterate 2
    · simp only [Bool.and_eq_true, Bool.not_eq_true'] at h_loop_1
      obtain ⟨⟨rfl, rfl⟩, _⟩ := h_loop_1
      exact walkedUp_step _ _ «at» _ steps invariant_6 (Option.some_get h_above).symm
    · simp only [Bool.and_eq_true, Bool.not_eq_true'] at h_loop_1
      obtain ⟨⟨rfl, rfl⟩, _⟩ := h_loop_1
      first
        | exact bestOf_take now back out _ «at» stays steps if_cond_1
        | exact bestOf_pass now back out _ «at» stays _ steps invariant_6 invariant_7 if_cond_1
  · simp only [Bool.and_eq_true, Bool.not_eq_true'] at h_loop_1
    obtain ⟨⟨rfl, rfl⟩, _⟩ := h_loop_1
    exact walkedUp_top _ _ «at» steps invariant_6 (by simpa [undone] using h_above)
  · simp only [Bool.and_eq_true, Bool.not_eq_true'] at h_loop_1
    obtain ⟨⟨rfl, rfl⟩, _⟩ := h_loop_1
    exact bestOf_pass now back out _ «at» stays _ steps invariant_6 invariant_7 if_cond_1
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ i toLook h_loop.2 h_loop.1 invariant_4 fun new => absurd new if_cond
    rwa [ite_eq_left if_cond_2] at on
  · exact toSettleIn_less _ _ _ h_loop.1
  · have on := roundOf_step nodes _ i toLook h_loop.2 h_loop.1 invariant_4 fun new => absurd new if_cond
    rwa [ite_eq_right if_cond_2] at on
