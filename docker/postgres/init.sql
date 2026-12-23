-- Enable required PostgreSQL extensions for Fawn V1.0 search (Vietnamese unaccent + trigram fuzzy search)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
