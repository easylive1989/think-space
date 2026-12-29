import «save-versions.def»

set_option velvet.semantics.termination "total"

prove_correct outdated by
  velvet_vcgen [outdated] with (expose_names; try finish)
  case ensures_1 =>
    unfold Pure.outdated outOfDate
    by_cases s : id ∈ stored
    · by_cases b : id ∈ base <;> cases checked <;> simp [s, b]
    · simp [s]

prove_correct saveVersions by
  velvet_vcgen [saveVersions] with (expose_names; try finish)
  case invariant_2 => simp [outOfDateIn]
  case invariant_5 => intro i hi; exact absurd hi (by simp)
  case invariant_6 => intro id; exact ⟨by simp [lastWrite], by simp [lastWrite]⟩
  case ensures_2 => exact fun j hj => (invariant_5 j (by omega)).1
  case ensures_3 => exact fun j hj => (invariant_5 j (by omega)).2.1
  case ensures_5 => exact fun j hj => (invariant_5 j (by omega)).2.2.2.1
  case ensures_4 =>
    obtain rfl : h = ids.size := by omega
    intro j hj all some
    exact (invariant_5 j (by omega)).2.2.1 (by simp [all, invariant_2.2 some])
  case ensures_6 =>
    obtain rfl : h = ids.size := by omega
    intro j hj fresh go
    refine ((invariant_5 j (by omega)).2.2.2.2 fresh ?_).2 (.inl hj)
    by_contra no
    simp only [Bool.not_eq_false, Bool.and_eq_true] at no
    exact go ⟨no.1, invariant_2.1 no.2⟩
  case ensures_7 =>
    obtain rfl : h = ids.size := by omega
    intro j hj hj' fresh go
    refine ((invariant_5 j (by omega)).2.2.2.2 fresh ?_).trans (or_iff_right (by omega))
    by_contra no
    simp only [Bool.not_eq_false, Bool.and_eq_true] at no
    exact go ⟨no.1, invariant_2.1 no.2⟩
  case invariant_2 =>
    rw [outOfDateIn_step, ← invariant_2, ← ensures_1]
    simp [if_cond]
  case invariant_2 =>
    rw [outOfDateIn_step, ← invariant_2, ← ensures_1]
    simp [if_cond]
  all_goals subst invariant_4
  case invariant_5 =>
    have old := ensures_1.1 if_cond
    exact answered_push _ _ _ _ _ _ _ _ _ invariant_5 (by omega) ⟨fun _ => old, fun _ => rfl⟩ (fun _ => by omega)
      (fun e => by omega) (fun fresh => absurd old fresh)
  case invariant_6 => exact remembers_same _ _ _ _ _ _ invariant_6 (by omega)
  all_goals have fresh := fun old => if_cond (ensures_1.2 old)
  case invariant_5 => exact (write_step _ _ _ _ _ _ _ _ _ _ require_2 invariant_5 invariant_6 fresh if_cond_1).1
  case invariant_6 => exact (write_step _ _ _ _ _ _ _ _ _ _ require_2 invariant_5 invariant_6 fresh if_cond_1).2
  case invariant_5 => exact skip_step _ _ _ _ _ _ _ _ _ _ invariant_5 invariant_6 fresh if_cond_1
  case invariant_6 => exact remembers_same _ _ _ _ _ _ invariant_6 (by omega)
