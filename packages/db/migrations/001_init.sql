CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password_hash text,
  kind text NOT NULL CHECK (kind IN ('NORMAL', 'EVAL')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_eval_password CHECK (
    (kind = 'EVAL' AND password_hash IS NULL)
    OR (kind = 'NORMAL' AND password_hash IS NOT NULL)
  )
);

CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  city text NOT NULL CHECK (city IN ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')),
  address_label text NOT NULL,
  lat double precision NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng double precision NOT NULL CHECK (lng >= -180 AND lng <= 180),
  is_demo_address boolean NOT NULL DEFAULT false,
  diet text NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens text[] NOT NULL DEFAULT '{}',
  default_budget integer NOT NULL CHECK (default_budget > 0),
  CONSTRAINT profiles_allergens_known CHECK (
    allergens <@ ARRAY['peanut', 'tree_nut', 'gluten', 'dairy', 'egg', 'soy', 'shellfish']::text[]
  ),
  version bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('WEB_SESSION', 'MCP', 'EVAL')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen timestamptz
);

CREATE TABLE restaurants (
  id text PRIMARY KEY CHECK (id ~ '^R[0-9]{3}$'),
  name text NOT NULL,
  city text NOT NULL CHECK (city IN ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')),
  cuisine text NOT NULL,
  raw_description text NOT NULL,
  safe_description text NOT NULL,
  lat double precision NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng double precision NOT NULL CHECK (lng >= -180 AND lng <= 180),
  rating numeric NOT NULL CHECK (rating >= 0 AND rating <= 5),
  open_hours text NOT NULL,
  is_open boolean NOT NULL,
  price_band integer NOT NULL CHECK (price_band BETWEEN 1 AND 4),
  catalogue_version integer NOT NULL DEFAULT 1
);

CREATE TABLE dishes (
  id text PRIMARY KEY CHECK (id ~ '^D[0-9]{4}$'),
  restaurant_id text NOT NULL REFERENCES restaurants (id),
  name text NOT NULL,
  veg_type text NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level integer NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens text[] NOT NULL DEFAULT '{}',
  price integer NOT NULL CHECK (price > 0),
  prep_minutes integer NOT NULL CHECK (prep_minutes >= 0),
  rating numeric NOT NULL CHECK (rating >= 0 AND rating <= 5),
  catalogue_version integer NOT NULL DEFAULT 1,
  CONSTRAINT dishes_jain_implies_veg CHECK (NOT jain_friendly OR veg_type = 'veg'),
  CONSTRAINT dishes_allergens_known CHECK (
    allergens <@ ARRAY['peanut', 'tree_nut', 'gluten', 'dairy', 'egg', 'soy', 'shellfish']::text[]
  )
);

CREATE TABLE city_centroids (
  city text PRIMARY KEY CHECK (city IN ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')),
  lat double precision NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng double precision NOT NULL CHECK (lng >= -180 AND lng <= 180)
);

CREATE TABLE carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('ACTIVE', 'ORDERED', 'ABANDONED')),
  version bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
  constraints jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX carts_one_active_per_user ON carts (user_id) WHERE state = 'ACTIVE';

CREATE TABLE cart_items (
  cart_id uuid NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes (id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  PRIMARY KEY (cart_id, dish_id)
);

CREATE TABLE confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  cart_id uuid NOT NULL,
  cart_version bigint NOT NULL,
  profile_version bigint NOT NULL,
  quote_hash text NOT NULL,
  snapshot jsonb NOT NULL,
  total integer NOT NULL CHECK (total >= 0),
  required_budget_ack boolean NOT NULL DEFAULT false,
  required_high_ack boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  invalidated_at timestamptz,
  placement_key_hash text,
  UNIQUE (id, user_id),
  FOREIGN KEY (cart_id, user_id) REFERENCES carts (id, user_id)
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  confirmation_id uuid NOT NULL UNIQUE,
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  address_snapshot jsonb NOT NULL,
  price_snapshot jsonb NOT NULL,
  cart_version bigint NOT NULL,
  total integer NOT NULL CHECK (total >= 0),
  estimated_eta_minutes integer NOT NULL CHECK (estimated_eta_minutes >= 0),
  status text NOT NULL CHECK (
    status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')
  ),
  placed_at timestamptz NOT NULL DEFAULT now(),
  accepted_at_planned timestamptz NOT NULL,
  preparing_at_planned timestamptz NOT NULL,
  out_for_delivery_at_planned timestamptz NOT NULL,
  delivered_at_planned timestamptz NOT NULL,
  cancelled_at timestamptz,
  version bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
  UNIQUE (id, user_id),
  FOREIGN KEY (confirmation_id, user_id) REFERENCES confirmations (id, user_id)
);

CREATE TABLE order_items (
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  dish_id text NOT NULL,
  restaurant_id text NOT NULL,
  restaurant_name text NOT NULL,
  dish_name text NOT NULL,
  unit_price integer NOT NULL CHECK (unit_price > 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  veg_type text NOT NULL,
  jain_friendly boolean NOT NULL,
  allergens text[] NOT NULL,
  prep_minutes integer NOT NULL,
  eta_minutes integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE order_events (
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  sequence integer NOT NULL CHECK (sequence >= 1),
  status text NOT NULL CHECK (
    status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')
  ),
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (order_id, sequence),
  UNIQUE (order_id, status)
);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  context_version bigint NOT NULL DEFAULT 1,
  structured_intent_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_referenced_dish_id text,
  UNIQUE (id, user_id)
);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  sequence integer NOT NULL CHECK (sequence >= 1),
  role text NOT NULL CHECK (role IN ('USER', 'ASSISTANT', 'TOOL')),
  content jsonb NOT NULL,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, sequence)
);

CREATE TABLE approval_state (
  conversation_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  pending_confirmation_hash text,
  cart_version bigint,
  quote_hash text,
  stage text NOT NULL,
  approval_nonce_hash text,
  approved_at timestamptz,
  high_ack_at timestamptz,
  budget_ack_at timestamptz,
  expires_at timestamptz,
  state_version bigint NOT NULL DEFAULT 1,
  FOREIGN KEY (conversation_id, user_id) REFERENCES conversations (id, user_id)
);

CREATE TABLE mutation_keys (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  operation text NOT NULL,
  idempotency_key_hash text NOT NULL,
  input_hash text NOT NULL,
  result_ref text,
  safe_result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, operation, idempotency_key_hash)
);

CREATE INDEX restaurants_city_open_cuisine_idx ON restaurants (city, is_open, cuisine);
CREATE INDEX dishes_restaurant_filters_idx ON dishes (restaurant_id, veg_type, price, spice_level);
CREATE INDEX carts_user_state_idx ON carts (user_id, state);
CREATE INDEX confirmations_user_cart_expires_idx ON confirmations (user_id, cart_id, expires_at);
CREATE INDEX orders_user_placed_idx ON orders (user_id, placed_at DESC);
CREATE INDEX orders_status_idx ON orders (status);
CREATE INDEX conversations_user_updated_idx ON conversations (user_id, updated_at);
CREATE INDEX auth_tokens_user_idx ON auth_tokens (user_id);
