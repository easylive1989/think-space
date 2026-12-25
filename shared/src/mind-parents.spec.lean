import LemmaScript

/-- `x` is one of the map's nodes. -/
def isNode (ids : Array String) (x : String) : Prop := x ∈ ids

/-- Where `n` steps up from `x` lead: `x` itself for 0, then its parent, and so on; none past the top. -/
def climb (parents : Std.HashMap String String) (x : String) : Nat → Option String
  | 0 => some x
  | n + 1 => (climb parents x n).bind fun y => parents[y]?

/-- Going up from `x`, one comes to `y` (or `x` is `y`). -/
def leadsTo (parents : Std.HashMap String String) (x y : String) : Prop := ∃ n, climb parents x n = some y

/-- Going up from `x`, one comes back to `x`. -/
def inLoop (parents : Std.HashMap String String) (x : String) : Prop := ∃ n, climb parents x (n + 1) = some x

/-- The centre hangs from nothing, and every other node from a node. -/
def hung (ids : Array String) (root : String) (parents : Std.HashMap String String) : Prop :=
  parents[root]? = none ∧ ∀ x, isNode ids x → x ≠ root → ∃ p, parents[x]? = some p ∧ isNode ids p

/-- A node keeps the parent it names, when that is a node and the node is in no loop. -/
def kept (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) : Prop :=
  ∀ x p, isNode ids x → x ≠ root → named.get? x = some p → isNode ids p → ¬ inLoop named x → parents[x]? = some p

/-- Whatever hangs from another parent than the one it names hangs from the centre. -/
def namedOrCentre (named : Std.HashMap String String) (root : String) (parents : Std.HashMap String String) : Prop :=
  ∀ x q, parents.get? x = some q → named.get? x = some q ∨ q = root

/-! What the loops of `mindParents` have done so far, for the proof. -/

/-- `nodes` holds the first `h` ids and nothing else. -/
def holdsFirst (nodes : Std.HashSet String) (ids : Array String) (h : Nat) : Prop :=
  ∀ x, nodes.contains x = true ↔ ∃ k, k < h ∧ ids[k]! = x

/-- `x` may hang from the centre in place of the parent it names: that one is not there, or `x` is in a loop. -/
def excused (ids : Array String) (named : Std.HashMap String String) (x : String) : Prop :=
  ∀ p, named.get? x = some p → isNode ids p → inLoop named x

/-- Every parent is a node: the one named, or the centre with an excuse. -/
def fair (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) : Prop :=
  ∀ x q, parents.get? x = some q → isNode ids q ∧ (named.get? x = some q ∨ q = root ∧ excused ids named x)

/-- The first `j` nodes hang from something. -/
def hungFirst (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (j : Nat) : Prop :=
  parents[root]? = none ∧ fair ids named root parents ∧ ∀ k, k < j → ids[k]! ≠ root → ∃ q, parents[ids[k]!]? = some q

/-- All of them do. -/
def drawn (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) : Prop :=
  hung ids root parents ∧ fair ids named root parents

/-- The ways up from the first `i` nodes are walked, and every node walked past leads to the centre. -/
def walked (ids : Array String) (root : String) (parents : Std.HashMap String String) (walk : Std.HashMap String Int)
    (i : Nat) : Prop :=
  walk[root]? = some (ids.size : Int) ∧
  (∀ (x : String) (v : Int), walk.get? x = some v → isNode ids x ∧ leadsTo parents x root ∧ (v < i ∨ v = ids.size)) ∧
  ∀ k, k < i → walk.contains ids[k]! = true

/-- On the way up from node `i`, standing on `at`: what this way walked past leads to `at`, the rest to the centre. -/
def onWay (ids : Array String) (root : String) (parents : Std.HashMap String String) (walk : Std.HashMap String Int)
    (i : Nat) («at» : String) : Prop :=
  walk[root]? = some (ids.size : Int) ∧ isNode ids «at» ∧
  (∀ (x : String) (v : Int), walk.get? x = some v → isNode ids x ∧
    (v = i ∧ (∃ n, climb parents x (n + 1) = some «at») ∨ leadsTo parents x root ∧ (v < i ∨ v = ids.size))) ∧
  (∀ k, k < i → walk.contains ids[k]! = true) ∧ (ids[i]! = «at» ∨ walk.contains ids[i]! = true)

theorem isNode_at (ids : Array String) (k : Nat) (h : k < ids.size) : isNode ids ids[k]! := by
  rw [getElem!_pos ids k h]
  exact Array.getElem_mem h

theorem isNode_iff (ids : Array String) (x : String) : isNode ids x ↔ ∃ k, k < ids.size ∧ ids[k]! = x := by
  constructor
  · intro h
    obtain ⟨k, hk, e⟩ := Array.getElem_of_mem h
    exact ⟨k, hk, by rw [getElem!_pos ids k hk, e]⟩
  · rintro ⟨k, hk, rfl⟩
    exact isNode_at ids k hk

theorem climb_add (parents : Std.HashMap String String) (x : String) (m n : Nat) :
    climb parents x (m + n) = (climb parents x m).bind fun y => climb parents y n := by
  induction n with
  | zero => cases climb parents x m <;> simp [climb]
  | succ n ih =>
    rw [← Nat.add_assoc, climb, ih]
    cases climb parents x m <;> simp [climb]

theorem leadsTo_trans (parents : Std.HashMap String String) (x y z : String) (h : leadsTo parents x y)
    (h' : leadsTo parents y z) : leadsTo parents x z := by
  obtain ⟨m, hm⟩ := h
  obtain ⟨n, hn⟩ := h'
  exact ⟨m + n, by simp [climb_add, hm, hn]⟩

/-- Hung elsewhere, `y` changes no way up that has not come to it yet. -/
theorem climb_cut (parents : Std.HashMap String String) (x y q : String) (n : Nat)
    (h : ∀ k, k < n → climb parents x k ≠ some y) : climb (parents.insert y q) x n = climb parents x n := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [climb, climb, ih fun k hk => h k (by omega)]
    cases hz : climb parents x n with
    | none => rfl
    | some z =>
      have : y ≠ z := fun e => h n (by omega) (by rw [hz, e])
      simp [Std.HashMap.getElem?_insert, this]

/-- With `y` hung from the centre, whatever led to `y` or to the centre leads to the centre. -/
theorem leadsTo_cut (parents : Std.HashMap String String) (x y root : String)
    (h : leadsTo parents x y ∨ leadsTo parents x root) : leadsTo (parents.insert y root) x root := by
  classical
  by_cases past : leadsTo parents x y
  · refine ⟨Nat.find past + 1, ?_⟩
    rw [climb, climb_cut parents x y root _ fun k hk => Nat.find_min past hk, Nat.find_spec past]
    simp
  · obtain ⟨n, hn⟩ := h.resolve_left past
    exact ⟨n, by rw [climb_cut parents x y root n fun k _ e => past ⟨k, e⟩, hn]⟩

/-- A loop among the parents as drawn so far is one among the parents named: the centre is in none. -/
theorem loop_named (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (x : String) (h : drawn ids named root parents) (loop : inLoop parents x)
    (ne : x ≠ root) : inLoop named x := by
  obtain ⟨n, hn⟩ := loop
  have same : ∀ k, k ≤ n + 1 → climb named x k = climb parents x k := by
    intro k
    induction k with
    | zero => intro _; rfl
    | succ k ih =>
      intro hk
      rw [climb, climb, ih (by omega)]
      have split := climb_add parents x k (n + 1 - k)
      rw [Nat.add_sub_cancel' (by omega), hn] at split
      cases hy : climb parents x k with
      | none => simp [hy] at split
      | some y =>
        have next := climb_add parents x (k + 1) (n + 1 - (k + 1))
        rw [Nat.add_sub_cancel' (by omega), hn, climb, hy] at next
        simp only [Option.bind_some] at next ⊢
        cases hq : parents[y]? with
        | none => simp [hq] at next
        | some q =>
          rcases (h.2 y q hq).2 with e | ⟨e, _⟩
          · exact e
          · subst e
            exfalso
            simp only [hq, Option.bind_some] at next
            generalize n + 1 - (k + 1) = m at next
            cases m with
            | zero => simp only [climb, Option.some.injEq] at next; exact ne next
            | succ m =>
              rw [Nat.add_comm, climb_add] at next
              simp [climb, h.1.1] at next
  exact ⟨n, by rw [same (n + 1) (Nat.le_refl _), hn]⟩

theorem kept_of_drawn (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (h : drawn ids named root parents) : kept ids named root parents := by
  intro x p node ne name there free
  obtain ⟨q, hq, _⟩ := h.1.2 x node ne
  rcases (h.2 x q hq).2 with e | ⟨_, excuse⟩
  · rw [hq, ← e, name]
  · exact absurd (excuse p name there) free

/-- A node in a loop, hung from the centre. -/
theorem drawn_cut (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (x : String) (h : drawn ids named root parents) (loop : inLoop parents x)
    (ne : x ≠ root) (centre : isNode ids root) : drawn ids named root (parents.insert x root) := by
  have named_loop := loop_named ids named root parents x h loop ne
  refine ⟨⟨by simp [Std.HashMap.getElem?_insert, ne, h.1.1], ?_⟩, ?_⟩
  · intro y node ney
    by_cases e : x = y
    · exact ⟨root, by simp [e], centre⟩
    · simpa [Std.HashMap.getElem?_insert, e] using h.1.2 y node ney
  · intro y q hq
    by_cases e : x = y
    · subst e
      have : root = q := by simpa using hq
      subst this
      exact ⟨centre, .inr ⟨rfl, fun _ _ _ => named_loop⟩⟩
    · exact h.2 y q (by simpa [Std.HashMap.getElem?_insert, e] using hq)

/-- As many nodes are walked past as there are, at most. -/
theorem walk_size (ids : Array String) (walk : Std.HashMap String Int) (h : ∀ x, x ∈ walk → isNode ids x) :
    walk.size ≤ ids.size := by
  have nodup : walk.keys.Nodup := by
    have := Std.HashMap.distinct_keys (m := walk)
    simpa [List.Nodup] using this
  have sub : walk.keys ⊆ ids.toList := by
    intro x hx
    have := h x (by simpa using hx)
    simpa [isNode] using this
  simpa using (List.subperm_of_subset nodup sub).length_le

/-! One lemma for each step of the loops. -/

theorem get_put {β : Type} (m : Std.HashMap String β) (a x : String) (v : β) :
    (m.insert a v).get? x = if a = x then some v else m.get? x := by
  simp [Std.HashMap.getElem?_insert]

theorem holdsFirst_nodes (nodes : Std.HashSet String) (ids : Array String) (x : String)
    (h : holdsFirst nodes ids ids.size) : nodes.contains x = true ↔ isNode ids x := by
  rw [h x, isNode_iff]

theorem hungFirst_step (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (j : Nat) (q : String) (h : hungFirst ids named root parents j)
    (ne : ids[j]! ≠ root) (node : isNode ids q)
    (why : named.get? ids[j]! = some q ∨ q = root ∧ excused ids named ids[j]!) :
    hungFirst ids named root (parents.insert ids[j]! q) (j + 1) := by
  refine ⟨?_, ?_, ?_⟩
  · have := get_put parents ids[j]! root q
    rw [ite_eq_right ne] at this
    exact this.trans h.1
  · intro x p hp
    rw [get_put] at hp
    by_cases e : ids[j]! = x
    · rw [ite_eq_left e] at hp
      obtain rfl := Option.some.inj hp
      exact e ▸ ⟨node, why⟩
    · rw [ite_eq_right e] at hp
      exact h.2.1 x p hp
  · intro k hk nek
    have put := get_put parents ids[j]! ids[k]! q
    by_cases e : ids[j]! = ids[k]!
    · exact ⟨q, put.trans (ite_eq_left e)⟩
    · obtain ⟨p, hp⟩ := h.2.2 k (by
        rcases Nat.lt_succ_iff_lt_or_eq.1 hk with l | rfl
        · exact l
        · exact absurd rfl e) nek
      exact ⟨p, (put.trans (ite_eq_right e)).trans hp⟩

theorem hungFirst_centre (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (j : Nat) (h : hungFirst ids named root parents j) (e : ids[j]! = root) :
    hungFirst ids named root parents (j + 1) := by
  refine ⟨h.1, h.2.1, fun k hk ne => h.2.2 k ?_ ne⟩
  rcases Nat.lt_succ_iff_lt_or_eq.1 hk with l | rfl
  · exact l
  · exact absurd e ne

theorem drawn_start (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (h : hungFirst ids named root parents ids.size) :
    drawn ids named root parents := by
  refine ⟨⟨h.1, ?_⟩, h.2.1⟩
  intro x node ne
  obtain ⟨k, hk, rfl⟩ := (isNode_iff ids x).1 node
  obtain ⟨q, hq⟩ := h.2.2 k hk ne
  exact ⟨q, hq, (h.2.1 _ q hq).1⟩

theorem walked_start (ids : Array String) (root : String) (parents : Std.HashMap String String)
    (centre : isNode ids root) : walked ids root parents ((∅ : Std.HashMap String Int).insert root ids.size) 0 := by
  refine ⟨by simp, ?_, fun k hk => absurd hk (by omega)⟩
  intro x v hv
  rw [get_put] at hv
  by_cases e : root = x
  · rw [ite_eq_left e] at hv
    subst e
    exact ⟨centre, ⟨0, rfl⟩, .inr (Option.some.inj hv).symm⟩
  · rw [ite_eq_right e] at hv
    simp at hv

theorem onWay_start (ids : Array String) (root : String) (parents : Std.HashMap String String)
    (walk : Std.HashMap String Int) (i : Nat) (h : walked ids root parents walk i) (hi : i < ids.size) :
    onWay ids root parents walk i ids[i]! := by
  refine ⟨h.1, isNode_at ids i hi, ?_, h.2.2, .inl rfl⟩
  intro x v hv
  obtain ⟨node, leads, which⟩ := h.2.1 x v hv
  exact ⟨node, .inr ⟨leads, which⟩⟩

/-- One step up. -/
theorem onWay_step (ids : Array String) (named : Std.HashMap String String) (root : String)
    (parents : Std.HashMap String String) (walk : Std.HashMap String Int) (i : Nat) («at» : String)
    (d : drawn ids named root parents) (h : onWay ids root parents walk i «at»)
    (new : walk.contains «at» = false) :
    ∃ up, parents[«at»]? = some up ∧ onWay ids root parents (walk.insert «at» i) i up := by
  have ne : «at» ≠ root := by
    intro e
    have : walk[root]? = none := by
      apply Std.HashMap.getElem?_eq_none
      rw [← Std.HashMap.contains_iff_mem, ← e, new]
      simp
    rw [h.1] at this
    cases this
  obtain ⟨up, hup, node⟩ := d.1.2 «at» h.2.1 ne
  have still : ∀ y, walk.contains y = true → (walk.insert «at» (i : Int)).contains y = true := by
    intro y hy
    simp [Std.HashMap.contains_insert, hy]
  refine ⟨up, hup, ?_, node, ?_, fun k hk => still _ (h.2.2.2.1 k hk), .inr ?_⟩
  · have := get_put walk «at» root (i : Int)
    rw [ite_eq_right ne] at this
    exact this.trans h.1
  · intro x v hv
    rw [get_put] at hv
    by_cases e : «at» = x
    · rw [ite_eq_left e] at hv
      subst e
      exact ⟨h.2.1, .inl ⟨(Option.some.inj hv).symm, 0, by simp [climb, hup]⟩⟩
    · rw [ite_eq_right e] at hv
      obtain ⟨nodex, way | old⟩ := h.2.2.1 x v hv
      · obtain ⟨hvi, n, hn⟩ := way
        exact ⟨nodex, .inl ⟨hvi, n + 1, by rw [climb, hn]; simpa using hup⟩⟩
      · exact ⟨nodex, .inr old⟩
  · rcases h.2.2.2.2 with e | e
    · simp [e]
    · exact still _ e

theorem onWay_size (ids : Array String) (root : String) (parents : Std.HashMap String String)
    (walk : Std.HashMap String Int) (i : Nat) («at» : String) (h : onWay ids root parents walk i «at»)
    (new : walk.contains «at» = false) : ids.size - (walk.insert «at» (i : Int)).size < ids.size - walk.size := by
  have grown : (walk.insert «at» (i : Int)).size = walk.size + 1 := by
    rw [Std.HashMap.size_insert]
    have : «at» ∉ walk := by rw [← Std.HashMap.contains_iff_mem, new]; simp
    simp [this]
  have fits := walk_size ids (walk.insert «at» (i : Int)) (by
    intro x hx
    rcases Std.HashMap.mem_insert.1 hx with e | e
    · have : «at» = x := by simpa using e
      exact this ▸ h.2.1
    · exact (h.2.2.1 x walk[x] (by simp [e])).1)
  omega

/-- The way ends where one was walked before, or at the centre. -/
theorem walked_met (ids : Array String) (root : String) (parents : Std.HashMap String String)
    (walk : Std.HashMap String Int) (i : Nat) («at» : String) (h : onWay ids root parents walk i «at»)
    (old : walk.contains «at» = true) (other : walk[«at»]! ≠ i) : walked ids root parents walk (i + 1) := by
  have mem : «at» ∈ walk := Std.HashMap.contains_iff_mem.1 old
  have there : walk.get? «at» = some walk[«at»]! := by simp [mem]
  have leads : leadsTo parents «at» root := by
    rcases (h.2.2.1 _ _ there).2 with ⟨e, _⟩ | ⟨l, _⟩
    · exact absurd e other
    · exact l
  refine ⟨h.1, ?_, ?_⟩
  · intro x v hv
    obtain ⟨node, ⟨e, n, hn⟩ | ⟨l, which⟩⟩ := h.2.2.1 x v hv
    · exact ⟨node, leadsTo_trans _ _ _ _ ⟨n + 1, hn⟩ leads, .inl (by omega)⟩
    · exact ⟨node, l, which.imp (by omega) id⟩
  · intro k hk
    rcases Nat.lt_succ_iff_lt_or_eq.1 hk with l | rfl
    · exact h.2.2.2.1 k l
    · exact h.2.2.2.2.elim (fun e => e ▸ old) id

/-- The way came back to itself: a loop, and `at` is on it. -/
theorem onWay_loop (ids : Array String) (root : String) (parents : Std.HashMap String String)
    (walk : Std.HashMap String Int) (i : Nat) («at» : String) (h : onWay ids root parents walk i «at»)
    (hi : i < ids.size) (old : walk.contains «at» = true) (same : walk[«at»]! = i) :
    inLoop parents «at» ∧ «at» ≠ root := by
  have mem : «at» ∈ walk := Std.HashMap.contains_iff_mem.1 old
  have there : walk.get? «at» = some (i : Int) := by simp [mem, ← same]
  constructor
  · rcases (h.2.2.1 _ _ there).2 with ⟨_, l⟩ | ⟨_, which⟩
    · exact l
    · omega
  · intro e
    have centre : walk.get? «at» = some (ids.size : Int) := e ▸ h.1
    rw [there] at centre
    have := Option.some.inj centre
    omega

theorem walked_cut (ids : Array String) (root : String) (parents : Std.HashMap String String)
    (walk : Std.HashMap String Int) (i : Nat) («at» : String) (h : onWay ids root parents walk i «at»)
    (old : walk.contains «at» = true) : walked ids root (parents.insert «at» root) walk (i + 1) := by
  refine ⟨h.1, ?_, ?_⟩
  · intro x v hv
    obtain ⟨node, ⟨e, n, hn⟩ | ⟨l, which⟩⟩ := h.2.2.1 x v hv
    · exact ⟨node, leadsTo_cut _ _ _ _ (.inl ⟨n + 1, hn⟩), .inl (by omega)⟩
    · exact ⟨node, leadsTo_cut _ _ _ _ (.inr l), which.imp (by omega) id⟩
  · intro k hk
    rcases Nat.lt_succ_iff_lt_or_eq.1 hk with l | rfl
    · exact h.2.2.2.1 k l
    · exact h.2.2.2.2.elim (fun e => e ▸ old) id

theorem all_lead (ids : Array String) (root : String) (parents : Std.HashMap String String)
    (walk : Std.HashMap String Int) (h : walked ids root parents walk ids.size) (k : Nat) (hk : k < ids.size) :
    leadsTo parents ids[k]! root := by
  have mem : ids[k]! ∈ walk := Std.HashMap.contains_iff_mem.1 (h.2.2 k hk)
  exact (h.2.1 _ walk[ids[k]!] (by simp [mem])).2.1
