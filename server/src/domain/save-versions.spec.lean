import «save-versions.types»

/-- The versions the server holds are never below zero. -/
def notNegative (stored : Std.HashMap String Int) : Prop := ∀ (x : String) (v : Int), stored.get? x = some v → 0 ≤ v

/-- The server has `id`, at another version than the change was made on. -/
def outOfDate (stored base : Std.HashMap String Int) (checked : Bool) (id : String) : Prop :=
  checked = true ∧ ∃ v, stored.get? id = some v ∧ base.get? id ≠ some v

/-- One of the first `n` is. -/
def outOfDateIn (stored base : Std.HashMap String Int) (checked : Bool) (ids : Array String) (n : Nat) : Prop :=
  ∃ k, k < n ∧ outOfDate stored base checked ids[k]!

/-- One of them all is. -/
def someOutOfDate (stored base : Std.HashMap String Int) (checked : Bool) (ids : Array String) : Prop :=
  outOfDateIn stored base checked ids ids.size

/-- The last of the first `n` that wrote `id`, going by their answers. -/
def lastWrite (ids : Array String) (answers : Array Int) (id : String) : Nat → Option Nat
  | 0 => none
  | n + 1 => if ids[n]! = id ∧ 0 < answers[n]! then some n else lastWrite ids answers id n

/-- The version the element of `ids[i]` has just before: the last one this save gave it, else the server's, else 0. -/
def versionBefore (stored : Std.HashMap String Int) (ids : Array String) (answers : Array Int) (i : Nat) : Int :=
  match lastWrite ids answers ids[i]! i with
  | some j => answers[j]!
  | none => (stored.get? ids[i]!).getD 0

/-- It is there just before: this save wrote it last, or did not touch it and the server has it, not deleted. -/
def liveBefore (stored : Std.HashMap String Int) (gone : Std.HashSet String) (upserts : Nat) (ids : Array String)
    (answers : Array Int) (i : Nat) : Prop :=
  match lastWrite ids answers ids[i]! i with
  | some j => j < upserts
  | none => stored.contains ids[i]! = true ∧ gone.contains ids[i]! = false

/-! What the loop of `saveVersions` has done so far, for the proof. -/

/-- The answer at `i` is right (`nothing`: with atomic, one is refused). -/
def rightAt (stored : Std.HashMap String Int) (gone : Std.HashSet String) (base : Std.HashMap String Int)
    (checked nothing : Bool) (upserts : Nat) (ids : Array String) (answers : Array Int) (i : Nat) : Prop :=
  -1 ≤ answers[i]! ∧
  (answers[i]! = -1 ↔ outOfDate stored base checked ids[i]!) ∧
  (nothing = true → answers[i]! ≤ 0) ∧
  (0 < answers[i]! → answers[i]! = versionBefore stored ids answers i + 1) ∧
  (¬ outOfDate stored base checked ids[i]! → nothing = false →
    (0 < answers[i]! ↔ i < upserts ∨ liveBefore stored gone upserts ids answers i))

/-- Every answer so far is. -/
def answered (stored : Std.HashMap String Int) (gone : Std.HashSet String) (base : Std.HashMap String Int)
    (checked nothing : Bool) (upserts : Nat) (ids : Array String) (answers : Array Int) : Prop :=
  ∀ i, i < answers.size → rightAt stored gone base checked nothing upserts ids answers i

/-- `wrote` and `alive` say what the last write of each element so far made of it. -/
def remembers (upserts : Nat) (ids : Array String) (answers : Array Int) (wrote : Std.HashMap String Int)
    (alive : Std.HashMap String Bool) : Prop :=
  ∀ id, wrote.get? id = (lastWrite ids answers id answers.size).map (fun j => answers[j]!) ∧
    alive.get? id = (lastWrite ids answers id answers.size).map (fun j => decide (j < upserts))

theorem push_old (answers : Array Int) (a : Int) (k : Nat) (h : k < answers.size) :
    (answers.push a)[k]! = answers[k]! := by
  rw [getElem!_pos _ k (by simp; omega), getElem!_pos _ k h, Array.getElem_push_lt h]

theorem push_new (answers : Array Int) (a : Int) : (answers.push a)[answers.size]! = a := by
  rw [getElem!_pos _ _ (by simp), Array.getElem_push_eq]

theorem lastWrite_push (ids : Array String) (answers : Array Int) (a : Int) (id : String) (n : Nat)
    (h : n ≤ answers.size) : lastWrite ids (answers.push a) id n = lastWrite ids answers id n := by
  induction n with
  | zero => rfl
  | succ n ih => rw [lastWrite, lastWrite, ih (by omega), push_old _ _ _ (by omega)]

theorem lastWrite_lt (ids : Array String) (answers : Array Int) (id : String) (n j : Nat)
    (h : lastWrite ids answers id n = some j) : j < n ∧ 0 < answers[j]! := by
  induction n with
  | zero => cases h
  | succ n ih =>
    rw [lastWrite] at h
    split at h
    · rename_i e
      obtain rfl := Option.some.inj h
      exact ⟨by omega, e.2⟩
    · have := ih h
      exact ⟨by omega, this.2⟩

theorem versionBefore_push (stored : Std.HashMap String Int) (ids : Array String) (answers : Array Int) (a : Int)
    (i : Nat) (h : i ≤ answers.size) :
    versionBefore stored ids (answers.push a) i = versionBefore stored ids answers i := by
  unfold versionBefore
  rw [lastWrite_push _ _ _ _ _ h]
  cases e : lastWrite ids answers ids[i]! i with
  | none => rfl
  | some j => exact push_old _ _ _ (by have := (lastWrite_lt _ _ _ _ _ e).1; omega)

theorem liveBefore_push (stored : Std.HashMap String Int) (gone : Std.HashSet String) (upserts : Nat)
    (ids : Array String) (answers : Array Int) (a : Int) (i : Nat) (h : i ≤ answers.size) :
    liveBefore stored gone upserts ids (answers.push a) i = liveBefore stored gone upserts ids answers i := by
  unfold liveBefore
  rw [lastWrite_push _ _ _ _ _ h]

/-- One more answer, right for what was there just before. -/
theorem answered_push (stored : Std.HashMap String Int) (gone : Std.HashSet String) (base : Std.HashMap String Int)
    (checked nothing : Bool) (upserts : Nat) (ids : Array String) (answers : Array Int) (a : Int)
    (h : answered stored gone base checked nothing upserts ids answers)
    (low : -1 ≤ a) (old : a = -1 ↔ outOfDate stored base checked ids[answers.size]!) (stop : nothing = true → a ≤ 0)
    (one : 0 < a → a = versionBefore stored ids answers answers.size + 1)
    (all : ¬ outOfDate stored base checked ids[answers.size]! → nothing = false →
      (0 < a ↔ answers.size < upserts ∨ liveBefore stored gone upserts ids answers answers.size)) :
    answered stored gone base checked nothing upserts ids (answers.push a) := by
  intro i hi
  have hi : i < answers.size + 1 := by simpa using hi
  unfold rightAt
  rw [versionBefore_push _ _ _ _ _ (by omega), liveBefore_push _ _ _ _ _ _ _ (by omega)]
  by_cases last : i = answers.size
  · subst last
    rw [push_new]
    exact ⟨low, old, stop, one, all⟩
  · rw [push_old _ _ _ (by omega)]
    exact h i (by omega)

theorem remembers_same (upserts : Nat) (ids : Array String) (answers : Array Int) (wrote : Std.HashMap String Int)
    (alive : Std.HashMap String Bool) (a : Int) (h : remembers upserts ids answers wrote alive) (no : ¬ 0 < a) :
    remembers upserts ids (answers.push a) wrote alive := by
  intro id
  have same : lastWrite ids (answers.push a) id (answers.push a).size = lastWrite ids answers id answers.size := by
    rw [Array.size_push, lastWrite, push_new, ite_eq_right (fun e => no e.2), lastWrite_push _ _ _ _ _ (Nat.le_refl _)]
  rw [same, (h id).1, (h id).2]
  refine ⟨?_, rfl⟩
  cases e : lastWrite ids answers id answers.size with
  | none => rfl
  | some j => simp only [Option.map_some, push_old _ _ _ (lastWrite_lt _ _ _ _ _ e).1]

theorem remembers_write (upserts : Nat) (ids : Array String) (answers : Array Int) (wrote : Std.HashMap String Int)
    (alive : Std.HashMap String Bool) (a : Int) (h : remembers upserts ids answers wrote alive) (yes : 0 < a) :
    remembers upserts ids (answers.push a) (wrote.insert ids[answers.size]! a)
      (alive.insert ids[answers.size]! (decide (answers.size < upserts))) := by
  intro id
  rw [Array.size_push, lastWrite, push_new, lastWrite_push _ _ _ _ _ (Nat.le_refl _)]
  by_cases e : ids[answers.size]! = id
  · rw [ite_eq_left ⟨e, yes⟩]
    subst e
    simp only [Option.map_some, push_new]
    exact ⟨by simp, by simp⟩
  · rw [ite_eq_right (fun x => e x.1)]
    have w : (wrote.insert ids[answers.size]! a).get? id = wrote.get? id := by
      simp [Std.HashMap.getElem?_insert, e]
    have l : (alive.insert ids[answers.size]! (decide (answers.size < upserts))).get? id = alive.get? id := by
      simp [Std.HashMap.getElem?_insert, e]
    rw [w, l, (h id).1, (h id).2]
    refine ⟨?_, rfl⟩
    cases f : lastWrite ids answers id answers.size with
    | none => rfl
    | some j => simp only [Option.map_some, push_old _ _ _ (lastWrite_lt _ _ _ _ _ f).1]

/-- What `version` reads is the version just before, and never below zero. -/
theorem version_is (stored : Std.HashMap String Int) (upserts : Nat) (ids : Array String) (answers : Array Int)
    (wrote : Std.HashMap String Int) (alive : Std.HashMap String Bool) (h : remembers upserts ids answers wrote alive)
    (pos : notNegative stored) :
    ((wrote.get? ids[answers.size]!).or (stored.get? ids[answers.size]!)).getD 0 =
      versionBefore stored ids answers answers.size ∧ 0 ≤ versionBefore stored ids answers answers.size := by
  unfold versionBefore
  rw [(h _).1]
  cases e : lastWrite ids answers ids[answers.size]! answers.size with
  | none =>
    refine ⟨rfl, ?_⟩
    cases s : stored.get? ids[answers.size]! with
    | none => simp
    | some v => simpa using pos _ v s
  | some j => exact ⟨rfl, Int.le_of_lt (lastWrite_lt _ _ _ _ _ e).2⟩

theorem live_is (stored : Std.HashMap String Int) (gone : Std.HashSet String) (upserts : Nat) (ids : Array String)
    (answers : Array Int) (wrote : Std.HashMap String Int) (alive : Std.HashMap String Bool)
    (h : remembers upserts ids answers wrote alive) :
    (alive.get? ids[answers.size]!).getD (stored.contains ids[answers.size]! && !gone.contains ids[answers.size]!) = true ↔
      liveBefore stored gone upserts ids answers answers.size := by
  unfold liveBefore
  rw [(h _).2]
  cases e : lastWrite ids answers ids[answers.size]! answers.size with
  | none => simp
  | some j => simp

theorem get_or {α : Type} [Inhabited α] (m : Std.HashMap String α) (x : String) (d : α) :
    (if m.contains x = true then m[x]! else d) = (m.get? x).getD d := by
  by_cases h : x ∈ m <;> simp [h]

/-- The version as the code reads it: this save's last, else the server's, else 0. -/
def readVersion (stored wrote : Std.HashMap String Int) (id : String) : Int :=
  if wrote.contains id = true then wrote[id]! else if stored.contains id = true then stored[id]! else 0

theorem readVersion_is (stored wrote : Std.HashMap String Int) (id : String) :
    readVersion stored wrote id = ((wrote.get? id).or (stored.get? id)).getD 0 := by
  unfold readVersion
  by_cases h : id ∈ wrote
  · simp [h]
  · by_cases s : id ∈ stored <;> simp [h, s]

/-- Something to write, and nothing against it: one version on. -/
theorem write_step (stored : Std.HashMap String Int) (gone : Std.HashSet String) (base : Std.HashMap String Int)
    (checked nothing : Bool) (upserts : Nat) (ids : Array String) (answers : Array Int) (wrote : Std.HashMap String Int)
    (alive : Std.HashMap String Bool) (pos : notNegative stored)
    (h : answered stored gone base checked nothing upserts ids answers) (r : remembers upserts ids answers wrote alive)
    (fresh : ¬ outOfDate stored base checked ids[answers.size]!)
    (go : (!nothing && (decide (answers.size < upserts) || if alive.contains ids[answers.size]! = true then
      alive[ids[answers.size]!]! else stored.contains ids[answers.size]! && !gone.contains ids[answers.size]!)) = true) :
    answered stored gone base checked nothing upserts ids
      (answers.push (readVersion stored wrote ids[answers.size]! + 1)) ∧
    remembers upserts ids (answers.push (readVersion stored wrote ids[answers.size]! + 1))
      (wrote.insert ids[answers.size]! (readVersion stored wrote ids[answers.size]! + 1))
      (alive.insert ids[answers.size]! (decide (answers.size < upserts))) := by
  obtain ⟨is, low⟩ := version_is stored upserts ids answers wrote alive r pos
  rw [← readVersion_is] at is
  rw [get_or] at go
  simp only [Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq, Bool.not_eq_true'] at go
  rw [is]
  refine ⟨answered_push _ _ _ _ _ _ _ _ _ h (by omega) ⟨fun e => by omega, fun e => absurd e fresh⟩
    (fun n => by simp [go.1] at n) (fun _ => rfl) (fun _ _ => ⟨fun _ => ?_, fun _ => by omega⟩),
    remembers_write _ _ _ _ _ _ r (by omega)⟩
  refine go.2.imp id fun l => (live_is stored gone upserts ids answers wrote alive r).1 ?_
  simpa using l

/-- Nothing to write. -/
theorem skip_step (stored : Std.HashMap String Int) (gone : Std.HashSet String) (base : Std.HashMap String Int)
    (checked nothing : Bool) (upserts : Nat) (ids : Array String) (answers : Array Int) (wrote : Std.HashMap String Int)
    (alive : Std.HashMap String Bool)
    (h : answered stored gone base checked nothing upserts ids answers) (r : remembers upserts ids answers wrote alive)
    (fresh : ¬ outOfDate stored base checked ids[answers.size]!)
    (go : ¬ (!nothing && (decide (answers.size < upserts) || if alive.contains ids[answers.size]! = true then
      alive[ids[answers.size]!]! else stored.contains ids[answers.size]! && !gone.contains ids[answers.size]!)) = true) :
    answered stored gone base checked nothing upserts ids (answers.push 0) := by
  rw [get_or] at go
  refine answered_push _ _ _ _ _ _ _ _ _ h (by omega) ⟨fun e => by omega, fun e => absurd e fresh⟩
    (fun _ => Int.le_refl _) (fun e => by omega) (fun _ n => ⟨fun e => by omega, fun yes => ?_⟩)
  refine absurd ?_ go
  simp only [Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq, Bool.not_eq_true']
  refine ⟨n, yes.imp id fun l => ?_⟩
  simpa using (live_is stored gone upserts ids answers wrote alive r).2 l

theorem outOfDateIn_step (stored base : Std.HashMap String Int) (checked : Bool) (ids : Array String) (n : Nat) :
    outOfDateIn stored base checked ids (n + 1) ↔
      outOfDateIn stored base checked ids n ∨ outOfDate stored base checked ids[n]! := by
  constructor
  · rintro ⟨k, hk, e⟩
    by_cases last : k = n
    · exact .inr (last ▸ e)
    · exact .inl ⟨k, by omega, e⟩
  · rintro (⟨k, hk, e⟩ | e)
    · exact ⟨k, by omega, e⟩
    · exact ⟨n, by omega, e⟩
