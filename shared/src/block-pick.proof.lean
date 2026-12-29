import «block-pick.def»

set_option velvet.semantics.termination "total"

prove_correct blockRuns by
  velvet_vcgen [blockRuns] with (expose_names; try finish)
  · exact diffTo_start a b
  · exact isDiff_last a b runs _ _ invariant_6 (by omega) (by omega)
  · simp only [Bool.or_eq_true, decide_eq_true_eq] at if_cond
    exact isDiff_done a b runs _ _ invariant_6 (by omega) (by omega)
  · simp only [Bool.and_eq_true, decide_eq_true_eq] at if_cond
    exact diffTo_keep a b runs _ _ i j invariant_6 invariant_2 invariant_4 if_cond.1.1.2 if_cond.1.2 if_cond.2
  · simp only [Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq] at if_cond if_cond_1
    have hi : «at» = i := by omega
    have hj : «from» = j := by omega
    subst hi hj
    exact diffTo_keep_only a b runs _ _ invariant_6 if_cond.1.1.2 if_cond.1.2 if_cond.2

prove_correct pickBlocks by
  velvet_vcgen [pickBlocks] with (expose_names; try finish)
  · exact wovenTo_start a b runs picked require_1
  · exact woven_end a b runs picked i j out invariant_6 h_done_with_1
  · exact fun h => (woven_end a b runs picked i j out invariant_6 h_done_with_1).trans (woven_none a b runs picked require_1 h)
  · exact fun d h => (woven_end a b runs picked i j out invariant_6 h_done_with_1).trans (woven_all a b runs picked d h)
  · exact wovenTo_keep a b runs picked _ i j out invariant_6 h_loop fun h => absurd h (by omega)
  · exact wovenIn_start a b runs picked k i j out invariant_3 h_loop h_done_with
  · exact wovenIn_turn a b runs picked k i j gone out invariant_4 h_done_with_1
  · exact wovenTo_next a b runs picked k i j come out invariant_5 h_done_with_2
  · simp only [Bool.and_eq_true, decide_eq_true_eq] at h_loop_1
    have := wovenIn_come a b runs picked k i j come out invariant_5 h_loop_1.1 h_loop_1.2
    rwa [ite_eq_left if_cond] at this
  · simp only [Bool.and_eq_true, decide_eq_true_eq] at h_loop_1
    have := wovenIn_come a b runs picked k i j come out invariant_5 h_loop_1.1 h_loop_1.2
    rwa [ite_eq_right if_cond] at this
  · simp only [Bool.and_eq_true, decide_eq_true_eq] at h_loop_1
    have := wovenIn_gone a b runs picked k i j gone out invariant_4 h_loop_1.1 h_loop_1.2
    rwa [ite_eq_right (by simpa using if_cond)] at this
  · simp only [Bool.and_eq_true, decide_eq_true_eq] at h_loop_1
    have := wovenIn_gone a b runs picked k i j gone out invariant_4 h_loop_1.1 h_loop_1.2
    rwa [ite_eq_left (by simpa using if_cond)] at this
  · simp only [Bool.and_eq_true, decide_eq_true_eq] at h_loop_1
    exact wovenTo_keep a b runs picked k i j out invariant_3 h_loop_1.2 fun _ => h_loop_1.1
