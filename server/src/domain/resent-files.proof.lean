import «resent-files.def»

set_option velvet.semantics.termination "total"

theorem fits_iff (a b c d : Int) : (decide (a ≤ b) && decide (c ≤ d)) = true ↔ a ≤ b ∧ c ≤ d := by
  simp only [Bool.and_eq_true, decide_eq_true_eq]

prove_correct resentFiles by
  velvet_vcgen [resentFiles] with (expose_names; try finish)
  case invariant_3 => intro k hk; simp at hk
  case invariant_4 => simp [sentCount]
  case invariant_5 => simp [sentBytes]
  case invariant_6 => simp [sentCount]
  case ensures_2 =>
    intro k hk
    exact invariant_3 k (by omega)
  all_goals
    subst invariant_2
    simp only [AGENT_RESEND_FILES_MAX, AGENT_RESEND_BYTES_MAX] at *
  case invariant_3 | invariant_3 =>
    apply picked_push _ _ _ _ _ h_loop invariant_3
    rw [← invariant_4, ← invariant_5]
    exact fits_iff _ _ _ _
  case invariant_4 | invariant_4 =>
    rw [sentCount_new]
    simp only [if_cond]
    simp; omega
  case invariant_5 | invariant_5 =>
    rw [sentBytes_new _ _ _ h_loop]
    simp only [if_cond]
    simp; omega
  case invariant_6 =>
    intro _
    exact (fits_iff _ _ _ _).1 if_cond
  case invariant_6 =>
    rw [sentCount_new]
    simp only [if_cond]
    simpa using invariant_6
