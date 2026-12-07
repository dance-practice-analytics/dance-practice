-- FR-3.7.10: the dancer may mark a practice note as useful or not useful. The answer is
-- about the AI's note, not about the dancer's movement, and it is never sent to the model.
-- Null = not rated. The existing owner-only update policy covers it.

alter table public.feedback add column if not exists useful boolean;

comment on column public.feedback.useful is
  'FR-3.7.10: the owner''s rating of this note (true useful, false not useful, null not rated). Never sent to the model.';
