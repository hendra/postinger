-- Allow a media asset to be referenced by multiple posts in the same workspace.
-- Physical storage is shared (one object in Tigris) while posts.media_asset_ids
-- remains the source of truth for post-to-media references.
--
-- The previous unique partial index enforced single-post ownership via
-- attached_post_id, which blocked legitimate reuse and caused
-- "Media ini sudah dipakai pada postingan lain" on later posts.
drop index if exists public.idx_media_assets_attached_post;

-- Keep attached_post_id as nullable legacy metadata (no uniqueness constraint).
-- Reference safety is enforced by application checks + post.media_asset_ids.
