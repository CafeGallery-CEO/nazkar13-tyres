-- Run ONCE on an existing database (D1 console, one statement at a time). Only adds; nothing is deleted.
-- Adds the Product Model column to stock and a table that holds one photo per product model.
ALTER TABLE stock ADD COLUMN model TEXT;
CREATE TABLE IF NOT EXISTS model_images(key TEXT PRIMARY KEY,mime TEXT,data TEXT,updated TEXT DEFAULT CURRENT_TIMESTAMP);
