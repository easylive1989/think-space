import «mind-declined.def»

set_option velvet.semantics.termination "total"

prove_correct mindDeclined by
  velvet_vcgen [mindDeclined] with (expose_names; try finish)
  case invariant_2 => intro x; simp
  case invariant_5 =>
    obtain rfl : k = declined.size := by omega
    exact leftOut_start _ _ _ _ invariant_2
  case invariant_6 => exact looked_start _ _ _ _ _
  case ensures_1 =>
    intro j hj
    rw [getElem!_pos declined j hj]
    exact invariant_5.1 _ (Array.getElem_mem hj)
  case ensures_4 => exact invariant_5.2
  case ensures_2 | ensures_3 =>
    obtain rfl : toLook = 0 := by
      simp only [Bool.and_eq_true, decide_eq_true_eq] at h_done_with_1
      omega
    have fine := fun x => looked_all _ _ _ _ i require_1 (by omega) invariant_6 x
    first
      | exact noRing_end _ _ _ fine
      | exact whole_end _ _ _ fine
  case invariant_2 => exact firstOf_step _ _ _ invariant_2
  all_goals
    simp only [Bool.and_eq_true, decide_eq_true_eq] at h_loop
    have node : nodes[i]! ∈ nodes := by
      rw [getElem!_pos nodes i h_loop.2]
      exact Array.getElem_mem h_loop.2
  case invariant_8 => exact walkedUp_start _ _
  case invariant_8 =>
    simp only [Bool.and_eq_true, Bool.not_eq_true'] at h_loop_1
    obtain ⟨⟨rfl, rfl⟩, _⟩ := h_loop_1
    exact wentUp_step _ _ _ _ _ _ _ invariant_8 (Option.some_get h_above).symm
  case invariant_8 =>
    simp only [Bool.and_eq_true, Bool.not_eq_true'] at h_loop_1
    obtain ⟨⟨rfl, rfl⟩, _⟩ := h_loop_1
    exact wentUp_top _ _ _ _ _ _ invariant_8 (by simpa [settled] using h_above)
  -- each node looked at has a reason for one more to be left out, or is fine
  all_goals
    first
      | have why := reason_up _ _ _ _ _ _ require_1 (Option.some_get h_up).symm if_cond
          (by simpa only [if_cond_1, Bool.not_true, Bool.false_or] using if_cond_2)
      | have why := reason_gone _ _ _ _ _ _ node if_cond_1 (Option.some_get h_up).symm if_cond
      | have why := reason_ring _ _ _ _ _ node if_cond_1
          ((walk_answer _ _ _ _ _ _ _ _ _ require_1 invariant_8 h_done_with_1).1 if_cond_2)
      | have fine := fine_top _ _ _ _ h_up
      | have fine := fine_was _ _ _ _ _ if_cond_1 (Option.some_get h_up).symm
          (by simpa only [if_cond_1, Bool.not_true, Bool.false_or] using if_cond_2)
      | have fine := fine_there _ _ _ _ _ (Option.some_get h_up).symm if_cond fun _ ring =>
          if_cond_2 ((walk_answer _ _ _ _ _ _ _ _ _ require_1 invariant_8 h_done_with_1).2 ring)
      | have fine := fine_there _ _ _ _ _ (Option.some_get h_up).symm if_cond fun new =>
          absurd (by rw [new]; rfl) if_cond_1
  all_goals
    first
      | obtain ⟨there, new, wrong⟩ := why
        first
          | exact leftOut_more _ _ _ _ _ invariant_5 wrong
          | exact looked_start _ _ _ _ _
          | exact toSettle_more _ _ _ _ there new
      | first
          | exact toSettle_less _ _ _ h_loop.1
          | have on := looked_step _ _ _ _ _ _ h_loop.2 h_loop.1 invariant_6 fine
            split at on <;> first | exact on | (exfalso; omega)
