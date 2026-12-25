import «mind-parents.def»

set_option velvet.semantics.termination "total"

prove_correct mindParents by
  velvet_vcgen [mindParents] with (expose_names; try finish)
  case invariant_2 => intro x; simp
  case invariant_4 => exact ⟨by simp, fun x q hq => by simp at hq, fun k hk => absurd hk (by omega)⟩
  case invariant_6 =>
    obtain rfl : j = ids.size := by omega
    exact drawn_start _ _ _ _ invariant_4
  case invariant_7 => exact walked_start _ _ _ require_1
  case ensures_1 =>
    obtain rfl : i = ids.size := by omega
    exact all_lead _ _ _ _ invariant_7
  case ensures_2 => exact invariant_6.1
  case ensures_3 => exact kept_of_drawn _ _ _ _ invariant_6
  case ensures_4 => exact fun x q hq => (invariant_6.2 x q hq).2.imp id And.left
  case invariant_8 => exact onWay_start _ _ _ _ _ invariant_7 h_loop
  case invariant_6 =>
    obtain ⟨loop, ne⟩ := onWay_loop _ _ _ _ _ _ invariant_8 h_loop if_cond if_cond_1
    exact drawn_cut _ _ _ _ _ invariant_6 loop ne require_1
  case invariant_7 => exact walked_cut _ _ _ _ _ _ invariant_8 if_cond
  case invariant_7 => exact walked_met _ _ _ _ _ _ invariant_8 if_cond if_cond_1
  case termination | termination => exact onWay_size _ _ _ _ _ _ invariant_8 (by simpa using h_loop_1)
  case invariant_8 =>
    obtain ⟨up, hup, way⟩ := onWay_step _ _ _ _ _ _ _ invariant_6 invariant_8 (by simpa using h_loop_1)
    have : parents[«at»]! = up := by simp [getElem!_def, hup]
    exact this ▸ way
  case invariant_8 =>
    obtain ⟨up, hup, _⟩ := onWay_step _ _ _ _ _ _ _ invariant_6 invariant_8 (by simpa using h_loop_1)
    exact absurd (by simp [Std.HashMap.contains_eq_isSome_getElem?, hup]) if_cond
  case invariant_2 =>
    intro x
    have := invariant_2 x
    simp only [Std.HashSet.contains_insert, Bool.or_eq_true, beq_iff_eq, this]
    constructor
    · rintro (e | ⟨k, hk, e⟩)
      · exact ⟨h, by omega, e⟩
      · exact ⟨k, by omega, e⟩
    · rintro ⟨k, hk, e⟩
      by_cases last : k = h
      · exact .inl (last ▸ e)
      · exact .inr ⟨k, by omega, e⟩
  all_goals
    obtain rfl : h = ids.size := by omega
  case invariant_4 =>
    exact hungFirst_step _ _ _ _ _ _ invariant_4 if_cond ((holdsFirst_nodes _ _ _ invariant_2).1 if_cond_1)
      (.inl (Option.some_get h_p).symm)
  case invariant_4 =>
    refine hungFirst_step _ _ _ _ _ _ invariant_4 if_cond require_1 (.inr ⟨rfl, fun p hp node => ?_⟩)
    refine absurd ?_ if_cond_1
    rw [Option.get_of_eq_some h_p hp]
    exact (holdsFirst_nodes _ _ _ invariant_2).2 node
  case invariant_4 =>
    refine hungFirst_step _ _ _ _ _ _ invariant_4 if_cond require_1 (.inr ⟨rfl, fun p hp _ => ?_⟩)
    exact absurd (by rw [hp]; rfl) h_p
  case invariant_4 => exact hungFirst_centre _ _ _ _ _ invariant_4 (not_not.1 if_cond)
