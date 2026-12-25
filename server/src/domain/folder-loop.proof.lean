import «folder-loop.def»

set_option velvet.semantics.termination "total"

/-- The loop stopped, so its answer is right: it stands on `id`, or no way up leads there. -/
theorem answer (parents : Std.HashMap String String) (id p : String) (pastTop : Bool) («at» : String) (steps : Nat)
    (here : climbed pastTop «at» parents p steps) (before : notBefore parents p id steps)
    (stop : ¬ (!pastTop && decide («at» ≠ id) && decide (steps < parents.size)) = true) :
    (!pastTop && «at» == id) = true ↔ isAbove parents p id := by
  unfold climbed at here
  constructor
  · intro yes
    refine ⟨steps, ?_⟩
    rw [here]
    simp_all
  · intro above
    obtain ⟨n, short, there⟩ := climb_short parents p id above
    have late : steps ≤ n := by
      by_contra early
      exact before n (by omega) there
    cases pastTop with
    | true =>
      rw [climb_none parents p steps n (by simpa using here) late] at there
      cases there
    | false =>
      by_cases e : «at» = id
      · simp [e]
      · have : n = steps := by
          simp [e] at stop
          omega
        subst this
        rw [here] at there
        simp_all

prove_correct wouldLoop by
  velvet_vcgen [wouldLoop] with (expose_names; try finish)
  case invariant_2 => rfl
  case invariant_3 => intro k hk; omega
  case ensures_1 => simpa using answer parents id parentId pastTop «at» steps invariant_2 invariant_3 (by simpa using h_done_with)
  case ensures_2 =>
    intro no
    apply moved_no_loop
    rw [← answer parents id parentId pastTop «at» steps invariant_2 invariant_3 (by simpa using h_done_with)]
    simpa using no
  case ensures_3 =>
    intro yes
    apply moved_loops
    rw [← answer parents id parentId pastTop «at» steps invariant_2 invariant_3 (by simpa using h_done_with)]
    simpa using yes
  all_goals
    simp only [Bool.and_eq_true, Bool.not_eq_true', decide_eq_true_eq] at h_loop
    obtain ⟨⟨here, other⟩, _⟩ := h_loop
    subst here
    have stand : climb parents parentId steps = some «at» := by simpa [climbed] using invariant_2
  case invariant_2 => simp_all [climbed, climb, parentOf]
  case invariant_2 => simp_all [climbed, climb, parentOf]
  all_goals
    intro k hk e
    by_cases last : k = steps
    · subst last
      rw [stand] at e
      exact other (Option.some.inj e)
    · exact invariant_3 k (by omega) e
