import LemmaScript

/-- How many of the first `i` files (the newest ones) go. -/
def sentCount (goes : Array Bool) (i : Nat) : Int := ((goes.toList.take i).filter id).length

/-- The bytes of those of the first `i` files (the newest ones) that go. -/
def sentBytes (sizes : Array Int) (goes : Array Bool) (i : Nat) : Int :=
  (((sizes.toList.zip goes.toList).take i |>.filter fun p => p.2).map fun p => p.1).sum

/-! What the loop of `resentFiles` has done so far, for the proof. -/

/-- Each file answered so far goes exactly when it fits after the new message's own and the newer ones that go. -/
def picked (sizes : Array Int) (goes : Array Bool) (count bytes : Int) : Prop :=
  ∀ k : Nat, k < goes.size → (goes[k]! = true ↔
    count + sentCount goes k + 1 ≤ 20 ∧ bytes + sentBytes sizes goes k + sizes[k]! ≤ 20000000)

/-- A new answer changes nothing before it. -/
theorem sentCount_push (goes : Array Bool) (g : Bool) (k : Nat) (h : k ≤ goes.size) :
    sentCount (goes.push g) k = sentCount goes k := by
  have : k ≤ goes.toList.length := by simpa using h
  simp [sentCount, List.take_append_of_le_length this]

theorem sentCount_new (goes : Array Bool) (g : Bool) :
    sentCount (goes.push g) (goes.size + 1) = sentCount goes goes.size + if g then 1 else 0 := by
  have all : goes.toList.take goes.size = goes.toList := List.take_of_length_le (by simp)
  have all' : (goes.toList ++ [g]).take (goes.size + 1) = goes.toList ++ [g] := List.take_of_length_le (by simp)
  simp only [sentCount, Array.toList_push, all, all']
  cases g <;> simp

theorem zip_push (sizes : Array Int) (goes : Array Bool) (g : Bool) (k : Nat)
    (hk : k ≤ goes.size) : (sizes.toList.zip (goes.toList ++ [g])).take k = (sizes.toList.zip goes.toList).take k := by
  apply List.ext_getElem?
  intro n
  by_cases hn : n < k
  · simp only [List.getElem?_take, hn, ite_true, List.zip, List.getElem?_zipWith]
    rw [List.getElem?_append_left (by simp; omega)]
  · simp [hn]

theorem sentBytes_push (sizes : Array Int) (goes : Array Bool) (g : Bool) (k : Nat)
    (hk : k ≤ goes.size) : sentBytes sizes (goes.push g) k = sentBytes sizes goes k := by
  simp only [sentBytes, Array.toList_push, zip_push sizes goes g k hk]

theorem sentBytes_new (sizes : Array Int) (goes : Array Bool) (g : Bool) (h : goes.size < sizes.size) :
    sentBytes sizes (goes.push g) (goes.size + 1) =
      sentBytes sizes goes goes.size + if g then sizes[goes.size]! else 0 := by
  have at_end : (sizes.toList.zip (goes.toList ++ [g]))[goes.size]? = some (sizes[goes.size]!, g) := by
    simp [List.zip, h]
  simp only [sentBytes, Array.toList_push]
  rw [List.take_add_one, zip_push sizes goes g _ (Nat.le_refl _), at_end]
  cases g <;> simp

theorem picked_push (sizes : Array Int) (goes : Array Bool) (g : Bool) (count bytes : Int) (h : goes.size < sizes.size)
    (before : picked sizes goes count bytes)
    (new : g = true ↔ count + sentCount goes goes.size + 1 ≤ 20 ∧
      bytes + sentBytes sizes goes goes.size + sizes[goes.size]! ≤ 20000000) :
    picked sizes (goes.push g) count bytes := by
  intro k hk
  have le : k ≤ goes.size := by simp at hk; omega
  rw [sentCount_push goes g k le, sentBytes_push sizes goes g k le]
  by_cases last : k = goes.size
  · subst last
    simpa using new
  · have lt : k < goes.size := by omega
    have same : (goes.push g)[k]! = goes[k]! := by
      simp [getElem!_def, Array.getElem?_push, last]
    rw [same]
    exact before k lt
