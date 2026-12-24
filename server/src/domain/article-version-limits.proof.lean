import «article-version-limits.def»

set_option velvet.semantics.termination "total"

prove_correct bytesKept by
  velvet_vcgen [bytesKept] with (expose_names; try finish)
  · exact sawExactly_start versions
  · exact (sizeOfParts_start sizes versions).symm
  · have : i = count := by omega
    subst this
    rw [keptBytes_read]
    exact invariant_3
  · have : j = (versions[i]!).parts.size := by omega
    subst this
    rw [partsRead_version versions i (by omega)]
    exact invariant_5
  · have : j = (versions[i]!).parts.size := by omega
    subst this
    rw [partsRead_version versions i (by omega)]
    exact invariant_6
  · rw [partsRead_part versions i j h_loop_1]
    exact sawExactly_new _ _ _ invariant_5
  · have new : (versions[i]!).parts[j]! ∉ partsRead versions i j := by
      rw [← invariant_5]
      simpa using if_cond
    rw [partsRead_part versions i j h_loop_1, sizeOfParts_new _ _ _ new, invariant_6]
    congr 1
    by_cases known : sizes.contains (versions[i]!).parts[j]! = true <;>
      simp_all
  · rw [partsRead_part versions i j h_loop_1]
    exact sawExactly_old _ _ _ invariant_5 (by simpa using if_cond)
  · have old : (versions[i]!).parts[j]! ∈ partsRead versions i j := by
      rw [← invariant_5]
      simpa using if_cond
    rw [partsRead_part versions i j h_loop_1, sizeOfParts_old _ _ _ old]
    exact invariant_6

/-- The loop stops with one version left, or within both limits. -/
theorem stopped (keep : Nat) (bytes : Int)
    (h : ¬(decide (1 < keep) && (decide (MAX_VERSIONS < ↑keep) || decide (MAX_VERSION_BYTES < bytes))) = true) :
    keep ≤ 1 ∨ keep ≤ 30 ∧ bytes ≤ 2000000 := by
  simp only [Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq] at h
  simp only [MAX_VERSIONS, MAX_VERSION_BYTES] at h
  omega

/-- It goes on only past one of the limits. -/
theorem goes_on (keep : Nat) (bytes : Int)
    (h : (decide (1 < keep) && (decide (MAX_VERSIONS < ↑keep) || decide (MAX_VERSION_BYTES < bytes))) = true) :
    1 < keep ∧ (30 < keep ∨ 2000000 < bytes) := by
  simp only [Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq] at h
  simp only [MAX_VERSIONS, MAX_VERSION_BYTES] at h
  omega

prove_correct versionsToDrop by
  velvet_vcgen [versionsToDrop] with (expose_names; try finish)
  case ensures_4 =>
    have stop := stopped keep bytes h_done_with
    have all : drop.size + keep = i := invariant_7 (by omega)
    omega
  case ensures_5 =>
    intro h
    have stop := stopped keep bytes h_done_with
    have all : drop.size + keep = i := invariant_7 (by omega)
    have left : (versions.size : Int) - drop.size = keep := by omega
    rw [left, ← invariant_3]
    omega
  case invariant_8 =>
    intro a b ha hb hab
    rcases a with _ | a
    · have : b = i := by omega
      subst this
      simp
    · have ha' : a < drop.size := by simp at ha; omega
      rw [← invariant_8 a b ha' (by omega) (by omega)]
      simp [Array.getElem!_eq_getD, Array.getD_eq_getD_getElem?, Array.getElem?_append]
  case invariant_4 =>
    intro k hk hk'
    have more := goes_on keep bytes h_loop
    by_cases e : k = keep
    · subst e
      rw [← invariant_3]
      exact more.2
    · exact invariant_4 k (by omega) hk'
