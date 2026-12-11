-- Run ONCE on an existing database (D1 console). Only adds columns; nothing is deleted.
-- qty is blank (NULL) for existing tyres = "quantity not tracked", so they keep selling until you set a quantity.
ALTER TABLE stock ADD COLUMN qty INTEGER;
ALTER TABLE orders ADD COLUMN notes TEXT DEFAULT '';
ALTER TABLE customers ADD COLUMN notes TEXT DEFAULT '';
