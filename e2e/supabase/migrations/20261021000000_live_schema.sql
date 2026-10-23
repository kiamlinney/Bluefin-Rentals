


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."booking_rate" AS ENUM (
    'non-refundable',
    'refundable'
);


ALTER TYPE "public"."booking_rate" OWNER TO "postgres";


CREATE TYPE "public"."booking_status" AS ENUM (
    'pending',
    'confirmed',
    'failed',
    'canceled',
    'completed',
    'expired'
);


ALTER TYPE "public"."booking_status" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."auto_complete_bookings"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  set local session_replication_role = 'replica';

  update public.bookings b
  set status = 'completed'
  where b.status = 'confirmed'
    and b.end_time < now()
    and (
      b.end_time < now() - interval '48 hours'
      or not exists (
        select 1 from public.booking_extensions e
        where e.booking_id = b.id and e.status in ('pending', 'requested')
      )
    );

  reset session_replication_role;
end;
$$;


ALTER FUNCTION "public"."auto_complete_bookings"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."bookings_guard_status"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '');
  is_service boolean := jwt_role = 'service_role';
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'pending'::booking_status and not is_service then
      raise exception 'New bookings must start as pending';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if not is_service then
      raise exception 'status is server-managed and cannot be changed by this role';
    end if;

    if not (
      (old.status = 'pending'   and new.status in ('confirmed', 'expired', 'canceled', 'failed')) or
      (old.status = 'expired'   and new.status in ('confirmed', 'canceled')) or
      (old.status = 'failed'    and new.status in ('confirmed', 'canceled')) or
      (old.status = 'confirmed' and new.status in ('canceled', 'completed')) or
      (old.status = 'canceled'  and new.status = 'confirmed'
                                and old.refund_id is null and new.refund_id is null)
    ) then
      raise exception 'Illegal status transition: % -> %', old.status, new.status;
    end if;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."bookings_guard_status"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_access_trip_media"("target_booking_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    select
        exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.is_admin
        )
        or exists (
            select 1 from public.bookings b
            where b.id = target_booking_id and b.user_id = auth.uid()
        );
$$;


ALTER FUNCTION "public"."can_access_trip_media"("target_booking_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expire_stale_pending_bookings"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  set local session_replication_role = 'replica';

  update public.bookings
  set status = 'expired'
  where status = 'pending'
    and created_at < now() - interval '1 hour';

  reset session_replication_role;
end;
$$;


ALTER FUNCTION "public"."expire_stale_pending_bookings"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_car_unavailability"("car_id_param" bigint) RETURNS TABLE("start_time" timestamp with time zone, "end_time" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$begin
  return query
  select b.start_time, b.end_time
  from bookings b
  where b.car_id = car_id_param
    and b.status in ('confirmed');
end;$$;


ALTER FUNCTION "public"."get_car_unavailability"("car_id_param" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end; $$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_user_updated"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  update public.profiles
  set email = new.email
  where id = new.id;
  return new;
end; $$;


ALTER FUNCTION "public"."handle_user_updated"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce(
    (select is_admin from public.profiles where id = auth.uid()),
    false
  );
$$;


ALTER FUNCTION "public"."is_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_guard_server_columns"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '');
begin
  if jwt_role = 'service_role' or public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- nullif: these columns default to '' rather than null, and a new
    -- profile carrying the default is not setting anything.
    if coalesce(new.is_admin, false)
       or coalesce(new.identity_verified, false)
       or new.identity_verified_at is not null
       or nullif(new.stripe_identity_session_id, '') is not null
       or nullif(new.stripe_customer_id, '') is not null then
      raise exception 'admin, identity and payment fields are server-managed';
    end if;
    return new;
  end if;

  if new.is_admin                   is distinct from old.is_admin
     or new.identity_verified       is distinct from old.identity_verified
     or new.identity_verified_at    is distinct from old.identity_verified_at
     or new.stripe_identity_session_id is distinct from old.stripe_identity_session_id
     or new.stripe_customer_id      is distinct from old.stripe_customer_id then
    raise exception 'admin, identity and payment fields are server-managed';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_guard_server_columns"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."admin_changes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "car_id" bigint,
    "field" "text" NOT NULL,
    "old_value" "text",
    "new_value" "text",
    "changed_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."admin_changes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_additional_drivers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "full_name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "date_of_birth" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "user_id" "uuid",
    "invite_token_hash" "text",
    "invite_sent_at" timestamp with time zone,
    "accepted_at" timestamp with time zone
);


ALTER TABLE "public"."booking_additional_drivers" OWNER TO "postgres";


COMMENT ON COLUMN "public"."booking_additional_drivers"."user_id" IS 'The account that accepted the invite. Null until accepted. No FK to profiles on purpose (PGRST201).';



COMMENT ON COLUMN "public"."booking_additional_drivers"."invite_token_hash" IS 'sha256 (hex) of the invite link''s secret. Rotated on resend.';



COMMENT ON COLUMN "public"."booking_additional_drivers"."invite_sent_at" IS 'When the latest invite email was sent. Null if it has never been sent.';



COMMENT ON COLUMN "public"."booking_additional_drivers"."accepted_at" IS 'When the driver accepted the invite while signed in.';



CREATE TABLE IF NOT EXISTS "public"."booking_charges" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "category" "text",
    "description" "text" NOT NULL,
    "amount" numeric(10,2) NOT NULL,
    "tax_amount" numeric(10,2) DEFAULT 0 NOT NULL,
    "tax_lines" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "line_items" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "amount_captured" numeric(10,2) DEFAULT 0 NOT NULL,
    "amount_refunded" numeric(10,2) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'requires_payment'::"text" NOT NULL,
    "stripe_payment_intent_id" "text",
    "payment_method_id" "text",
    "failure_message" "text",
    "capture_before" timestamp with time zone,
    "keep_holding" boolean DEFAULT false NOT NULL,
    "renews_charge_id" "uuid",
    "refund_id" "text",
    "initiated_by" "text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "settled_at" timestamp with time zone,
    "receipt_sent_at" timestamp with time zone,
    "action_email_sent_at" timestamp with time zone,
    CONSTRAINT "booking_charges_amount_captured_check" CHECK (("amount_captured" >= (0)::numeric)),
    CONSTRAINT "booking_charges_amount_check" CHECK (("amount" >= (0)::numeric)),
    CONSTRAINT "booking_charges_amount_refunded_check" CHECK (("amount_refunded" >= (0)::numeric)),
    CONSTRAINT "booking_charges_description_check" CHECK ((("char_length"("btrim"("description")) >= 1) AND ("char_length"("btrim"("description")) <= 500))),
    CONSTRAINT "booking_charges_initiated_by_check" CHECK (("initiated_by" = ANY (ARRAY['guest'::"text", 'admin'::"text", 'system'::"text"]))),
    CONSTRAINT "booking_charges_kind_check" CHECK (("kind" = ANY (ARRAY['extension'::"text", 'extra'::"text", 'deposit'::"text", 'adjustment'::"text"]))),
    CONSTRAINT "booking_charges_status_check" CHECK (("status" = ANY (ARRAY['requires_payment'::"text", 'processing'::"text", 'authorized'::"text", 'succeeded'::"text", 'failed'::"text", 'canceled'::"text"]))),
    CONSTRAINT "booking_charges_tax_amount_check" CHECK (("tax_amount" >= (0)::numeric))
);


ALTER TABLE "public"."booking_charges" OWNER TO "postgres";


COMMENT ON TABLE "public"."booking_charges" IS 'Every charge after checkout, one row each. Service-role only; read through server functions that authorize the caller.';



CREATE TABLE IF NOT EXISTS "public"."booking_extensions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "from_end_time" timestamp with time zone NOT NULL,
    "to_end_time" timestamp with time zone NOT NULL,
    "mode" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "quote" "jsonb" NOT NULL,
    "amount" numeric(10,2) NOT NULL,
    "charge_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "decided_at" timestamp with time zone,
    "decided_by" "uuid",
    CONSTRAINT "booking_extensions_amount_check" CHECK (("amount" >= (0)::numeric)),
    CONSTRAINT "booking_extensions_mode_check" CHECK (("mode" = ANY (ARRAY['instant'::"text", 'request'::"text"]))),
    CONSTRAINT "booking_extensions_order_chk" CHECK (("to_end_time" > "from_end_time")),
    CONSTRAINT "booking_extensions_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'requested'::"text", 'confirmed'::"text", 'declined'::"text", 'expired'::"text", 'failed'::"text", 'canceled'::"text"])))
);


ALTER TABLE "public"."booking_extensions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_extras" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "extra_id" "text" NOT NULL,
    "name" "text" NOT NULL,
    "billing" "text" NOT NULL,
    "unit_price" numeric(10,2) NOT NULL,
    "quantity" integer NOT NULL,
    "amount" numeric(10,2) NOT NULL,
    "source" "text" NOT NULL,
    "status" "text" DEFAULT 'approved'::"text" NOT NULL,
    "charged" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "decided_at" timestamp with time zone,
    "charge_id" "uuid",
    CONSTRAINT "booking_extras_amount_check" CHECK (("amount" >= (0)::numeric)),
    CONSTRAINT "booking_extras_billing_check" CHECK (("billing" = ANY (ARRAY['per-trip'::"text", 'per-day'::"text"]))),
    CONSTRAINT "booking_extras_quantity_check" CHECK (("quantity" > 0)),
    CONSTRAINT "booking_extras_source_check" CHECK (("source" = ANY (ARRAY['checkout'::"text", 'post-booking'::"text"]))),
    CONSTRAINT "booking_extras_status_check" CHECK (("status" = ANY (ARRAY['approved'::"text", 'requested'::"text", 'declined'::"text"]))),
    CONSTRAINT "booking_extras_unit_price_check" CHECK (("unit_price" >= (0)::numeric))
);


ALTER TABLE "public"."booking_extras" OWNER TO "postgres";


COMMENT ON TABLE "public"."booking_extras" IS 'What extras a trip has, and what has been asked for. Mutable. bookings.price_quote keeps the frozen record of what was priced and charged at booking, which is what refunds are computed from.';



COMMENT ON COLUMN "public"."booking_extras"."charge_id" IS 'The hold/charge for a post-booking extra. Held when requested, captured on approval, released on decline.';



CREATE TABLE IF NOT EXISTS "public"."booking_vehicle_swaps" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "from_car_id" bigint NOT NULL,
    "to_car_id" bigint NOT NULL,
    "reason" "text" NOT NULL,
    "swapped_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "booking_vehicle_swaps_reason_check" CHECK ((("length"("btrim"("reason")) >= 1) AND ("length"("btrim"("reason")) <= 1000)))
);


ALTER TABLE "public"."booking_vehicle_swaps" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bookings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "car_id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "start_time" timestamp with time zone NOT NULL,
    "end_time" timestamp with time zone NOT NULL,
    "total_price" numeric NOT NULL,
    "status" "public"."booking_status" DEFAULT 'pending'::"public"."booking_status" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "stripe_payment_intent_id" "text",
    "pickup_location" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "miles_driven" bigint,
    "admin_notified_at" timestamp with time zone,
    "booking_rate" "public"."booking_rate" DEFAULT 'non-refundable'::"public"."booking_rate" NOT NULL,
    "price_quote" "jsonb",
    "canceled_at" timestamp with time zone,
    "canceled_by" "text",
    "cancellation_reason" "text",
    "refund_id" "text",
    "refunded_amount" numeric,
    "cancel_notified_at" timestamp with time zone,
    "guest_notified_at" timestamp with time zone,
    "payment_method_id" "text",
    "deposit_waived_at" timestamp with time zone,
    "deposit_waived_by" "uuid",
    "return_notified_at" timestamp with time zone,
    "post_trip_notified_at" timestamp with time zone,
    CONSTRAINT "bookings_canceled_by_chk" CHECK ((("canceled_by" IS NULL) OR ("canceled_by" = ANY (ARRAY['guest'::"text", 'admin'::"text", 'system'::"text"])))),
    CONSTRAINT "bookings_refunded_amount_chk" CHECK ((("refunded_amount" IS NULL) OR (("refunded_amount" >= (0)::numeric) AND ("refunded_amount" <= "total_price")))),
    CONSTRAINT "bookings_time_order_chk" CHECK (("end_time" > "start_time")),
    CONSTRAINT "bookings_total_price_nonneg_chk" CHECK (("total_price" >= (0)::numeric))
);


ALTER TABLE "public"."bookings" OWNER TO "postgres";


COMMENT ON COLUMN "public"."bookings"."admin_notified_at" IS 'Claim held by whichever confirmation path is sending the admin notification email. Null means unsent (or a send failed and released it).';



COMMENT ON COLUMN "public"."bookings"."price_quote" IS 'Immutable snapshot of the TripQuote the guest was charged against (src/lib/pricing.ts). Never recompute or backfill — refunds and receipts are derived from it. Null for bookings predating the column.';



COMMENT ON COLUMN "public"."bookings"."canceled_by" IS 'Who initiated the cancellation. Admin cancels always refund in full, so this is not reconstructable from refunded_amount.';



COMMENT ON COLUMN "public"."bookings"."refunded_amount" IS 'What was actually returned to the card. Null means no refund was issued — not that one failed.';



COMMENT ON COLUMN "public"."bookings"."cancel_notified_at" IS 'Claim held by whichever path is sending the cancellation emails. Null means unsent (or a send failed and released it).';



COMMENT ON COLUMN "public"."bookings"."guest_notified_at" IS 'Claim held by whichever confirmation path is sending the guest welcome email. Null means unsent, or a send failed and released it.';



COMMENT ON COLUMN "public"."bookings"."payment_method_id" IS 'Stripe PaymentMethod the guest saved at checkout (or later replaced) for this trip''s deposit and later charges.';



COMMENT ON COLUMN "public"."bookings"."deposit_waived_at" IS 'Set when an admin waives the deposit hold. Unlocks the lockbox code without a hold.';



COMMENT ON COLUMN "public"."bookings"."return_notified_at" IS 'Claim held by the sweep sending the return instructions (3/4 of the way through the trip). Null means unsent, or a send failed and released it.';



COMMENT ON COLUMN "public"."bookings"."post_trip_notified_at" IS 'Claim held by the sweep sending the post-trip thank-you once the trip is completed. Null means unsent, or a send failed and released it.';



CREATE TABLE IF NOT EXISTS "public"."car_blocked_dates" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "car_id" bigint NOT NULL,
    "start_date" "date" NOT NULL,
    "end_date" "date" NOT NULL,
    "reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "blocked_dates_order_chk" CHECK (("end_date" >= "start_date"))
);


ALTER TABLE "public"."car_blocked_dates" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."car_price_overrides" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "car_id" bigint NOT NULL,
    "date" "date" NOT NULL,
    "price" numeric NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "car_price_overrides_price_check" CHECK (("price" > (0)::numeric))
);


ALTER TABLE "public"."car_price_overrides" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."car_secrets" (
    "car_id" bigint NOT NULL,
    "lockbox_code" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "vin" "text"
);


ALTER TABLE "public"."car_secrets" OWNER TO "postgres";


COMMENT ON TABLE "public"."car_secrets" IS 'Service-role-only access details for a car. Never exposed to anon or authenticated; read only by server functions that have authorized the caller.';



CREATE TABLE IF NOT EXISTS "public"."cars" (
    "id" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "make" "text" NOT NULL,
    "model" "text" NOT NULL,
    "year" integer NOT NULL,
    "color" "text",
    "price_per_day" numeric NOT NULL,
    "image_url" "text",
    "is_available" boolean DEFAULT true,
    "mpg" integer,
    "num_seats" integer,
    "fuel_type" "text",
    "transmission" "text",
    "features" "jsonb",
    "license_plate" "text",
    "gallery_images" "text"[],
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "trim" "text" DEFAULT '0'::"text",
    "distance_fee" numeric,
    "turo_trip_count" integer,
    "turo_trip_count_at" timestamp with time zone,
    CONSTRAINT "cars_license_plate_check" CHECK ((("length"("license_plate") >= 1) AND ("length"("license_plate") <= 8))),
    CONSTRAINT "cars_mpg_check" CHECK (("mpg" > 0)),
    CONSTRAINT "cars_num_seats_check" CHECK (("num_seats" > 0)),
    CONSTRAINT "cars_turo_trip_count_chk" CHECK ((("turo_trip_count" IS NULL) OR ("turo_trip_count" >= 0))),
    CONSTRAINT "cars_turo_trip_count_pair_chk" CHECK ((("turo_trip_count" IS NULL) = ("turo_trip_count_at" IS NULL)))
);


ALTER TABLE "public"."cars" OWNER TO "postgres";


COMMENT ON COLUMN "public"."cars"."trim" IS 'extra information on vehicle model';



COMMENT ON COLUMN "public"."cars"."distance_fee" IS 'fee for additional miles driven, dollar amount';



ALTER TABLE "public"."cars" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."cars_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."customer_blocks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "license_number" "text",
    "reason" "text" NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "matched_block_id" "uuid",
    "blocked_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "lifted_at" timestamp with time zone,
    "lifted_by" "uuid",
    "lift_reason" "text",
    CONSTRAINT "customer_blocks_source_chk" CHECK (("source" = ANY (ARRAY['manual'::"text", 'license_match'::"text"]))),
    CONSTRAINT "customer_blocks_subject_chk" CHECK ((("user_id" IS NOT NULL) OR ("license_number" IS NOT NULL)))
);


ALTER TABLE "public"."customer_blocks" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customer_identities" (
    "user_id" "uuid" NOT NULL,
    "verification_session_id" "text" NOT NULL,
    "livemode" boolean DEFAULT false NOT NULL,
    "verified_at" timestamp with time zone,
    "first_name" "text",
    "last_name" "text",
    "dob" "date",
    "license_number" "text",
    "document_type" "text",
    "issuing_country" "text",
    "issuing_state" "text",
    "issued_date" "date",
    "expiration_date" "date",
    "address" "jsonb",
    "sensitive_captured" boolean DEFAULT false NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."customer_identities" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customer_notes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "body" "text" NOT NULL,
    "author_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "customer_notes_body_check" CHECK ((("length"("btrim"("body")) >= 1) AND ("length"("btrim"("body")) <= 4000)))
);


ALTER TABLE "public"."customer_notes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customer_tags" (
    "user_id" "uuid" NOT NULL,
    "tag" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "customer_tags_tag_check" CHECK ((("length"("btrim"("tag")) >= 1) AND ("length"("btrim"("tag")) <= 40)))
);


ALTER TABLE "public"."customer_tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."login_usernames" (
    "username" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "login_usernames_username_check" CHECK ((("username" = "lower"("username")) AND ("username" !~ '@'::"text") AND (("length"("username") >= 2) AND ("length"("username") <= 32))))
);


ALTER TABLE "public"."login_usernames" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pricing_periods" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "kind" "text" NOT NULL,
    "label" "text" NOT NULL,
    "start_date" "date" NOT NULL,
    "end_date" "date" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "pricing_periods_dates_chk" CHECK (("end_date" >= "start_date")),
    CONSTRAINT "pricing_periods_kind_check" CHECK (("kind" = ANY (ARRAY['busy'::"text", 'slow'::"text"]))),
    CONSTRAINT "pricing_periods_label_check" CHECK ((("char_length"("label") >= 1) AND ("char_length"("label") <= 80)))
);


ALTER TABLE "public"."pricing_periods" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pricing_settings" (
    "id" boolean DEFAULT true NOT NULL,
    "busy_multiplier" numeric(4,2) DEFAULT 1.40 NOT NULL,
    "slow_multiplier" numeric(4,2) DEFAULT 0.85 NOT NULL,
    "weekend_multiplier" numeric(4,2) DEFAULT 1.10 NOT NULL,
    "weekend_days" smallint[] DEFAULT '{5,6,0}'::smallint[] NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid",
    CONSTRAINT "pricing_settings_busy_multiplier_check" CHECK ((("busy_multiplier" >= 0.5) AND ("busy_multiplier" <= (3)::numeric))),
    CONSTRAINT "pricing_settings_id_check" CHECK ("id"),
    CONSTRAINT "pricing_settings_slow_multiplier_check" CHECK ((("slow_multiplier" >= 0.5) AND ("slow_multiplier" <= (3)::numeric))),
    CONSTRAINT "pricing_settings_weekend_days_check" CHECK (("weekend_days" <@ '{0,1,2,3,4,5,6}'::smallint[])),
    CONSTRAINT "pricing_settings_weekend_multiplier_check" CHECK ((("weekend_multiplier" >= 0.5) AND ("weekend_multiplier" <= (3)::numeric)))
);


ALTER TABLE "public"."pricing_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "full_name" "text",
    "date_of_birth" "date",
    "phone" "text" DEFAULT ''::"text",
    "address" "text",
    "city" "text",
    "state" "text",
    "zip" "text",
    "stripe_identity_session_id" "text" DEFAULT ''::"text",
    "identity_verified" boolean DEFAULT false,
    "identity_verified_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "email" "text",
    "is_admin" boolean DEFAULT false,
    "num_trips" integer DEFAULT 0,
    "stripe_customer_id" "text"
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


COMMENT ON COLUMN "public"."profiles"."num_trips" IS 'number of trips';



COMMENT ON COLUMN "public"."profiles"."stripe_customer_id" IS 'Stripe Customer the guest''s saved cards belong to. Server-managed. Mode-specific: a sandbox id is invalid under live keys, and getOrCreateCustomer replaces it.';



CREATE TABLE IF NOT EXISTS "public"."reviews" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid",
    "car_id" bigint NOT NULL,
    "user_id" "uuid",
    "reviewer_name" "text" NOT NULL,
    "rating" smallint NOT NULL,
    "body" "text" NOT NULL,
    "source" "text" DEFAULT 'bluefin'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "edited_at" timestamp with time zone,
    "removed_at" timestamp with time zone,
    CONSTRAINT "reviews_bluefin_has_booking_chk" CHECK ((("source" = 'turo'::"text") OR (("booking_id" IS NOT NULL) AND ("user_id" IS NOT NULL)))),
    CONSTRAINT "reviews_body_check" CHECK ((("char_length"("btrim"("body")) >= 1) AND ("char_length"("btrim"("body")) <= 2000))),
    CONSTRAINT "reviews_rating_check" CHECK ((("rating" >= 1) AND ("rating" <= 5))),
    CONSTRAINT "reviews_reviewer_name_check" CHECK ((("char_length"("btrim"("reviewer_name")) >= 1) AND ("char_length"("btrim"("reviewer_name")) <= 60))),
    CONSTRAINT "reviews_source_check" CHECK (("source" = ANY (ARRAY['bluefin'::"text", 'turo'::"text"])))
);


ALTER TABLE "public"."reviews" OWNER TO "postgres";


COMMENT ON COLUMN "public"."reviews"."reviewer_name" IS 'Snapshot of the name shown publicly: the guest''s first name at posting time, or the renter name typed in for an imported Turo review.';



COMMENT ON COLUMN "public"."reviews"."edited_at" IS 'Set when the guest edits their review; the public pages show "Edited".';



COMMENT ON COLUMN "public"."reviews"."removed_at" IS 'Set when an admin removes the review. The row is kept so the booking can''t be reviewed again.';



CREATE TABLE IF NOT EXISTS "public"."schedule_overlap_alerts" (
    "pair_key" "text" NOT NULL,
    "car_id" bigint NOT NULL,
    "notified_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."schedule_overlap_alerts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."trip_media" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "storage_path" "text" NOT NULL,
    "thumb_path" "text",
    "caption" "text",
    "mime_type" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "width" integer,
    "height" integer,
    "duration_seconds" numeric,
    "uploaded_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "trip_media_kind_check" CHECK (("kind" = ANY (ARRAY['photo'::"text", 'video'::"text"])))
);


ALTER TABLE "public"."trip_media" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."turo_bookings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "car_id" bigint NOT NULL,
    "gmail_message_id" "text" NOT NULL,
    "renter_name" "text",
    "start_time" timestamp with time zone NOT NULL,
    "end_time" timestamp with time zone NOT NULL,
    "turo_trip_id" "text",
    "raw_subject" "text",
    "synced_at" timestamp with time zone DEFAULT "now"(),
    "email_sent_at" timestamp with time zone,
    "swap_accepted_at" timestamp with time zone,
    "swap_car_confirmed_at" timestamp with time zone
);


ALTER TABLE "public"."turo_bookings" OWNER TO "postgres";


COMMENT ON COLUMN "public"."turo_bookings"."email_sent_at" IS 'When Turo sent the email this row was last written from (Gmail internalDate). The sync only overwrites a row with a strictly newer email, so a changed trip replaces its original dates.';



ALTER TABLE ONLY "public"."admin_changes"
    ADD CONSTRAINT "admin_changes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_additional_drivers"
    ADD CONSTRAINT "booking_additional_drivers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_charges"
    ADD CONSTRAINT "booking_charges_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_charges"
    ADD CONSTRAINT "booking_charges_stripe_payment_intent_id_key" UNIQUE ("stripe_payment_intent_id");



ALTER TABLE ONLY "public"."booking_extensions"
    ADD CONSTRAINT "booking_extensions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_extras"
    ADD CONSTRAINT "booking_extras_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_vehicle_swaps"
    ADD CONSTRAINT "booking_vehicle_swaps_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."car_blocked_dates"
    ADD CONSTRAINT "car_blocked_dates_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."car_price_overrides"
    ADD CONSTRAINT "car_price_overrides_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."car_price_overrides"
    ADD CONSTRAINT "car_price_overrides_unique" UNIQUE ("car_id", "date");



ALTER TABLE ONLY "public"."car_secrets"
    ADD CONSTRAINT "car_secrets_pkey" PRIMARY KEY ("car_id");



ALTER TABLE ONLY "public"."cars"
    ADD CONSTRAINT "cars_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customer_blocks"
    ADD CONSTRAINT "customer_blocks_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customer_identities"
    ADD CONSTRAINT "customer_identities_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."customer_notes"
    ADD CONSTRAINT "customer_notes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customer_tags"
    ADD CONSTRAINT "customer_tags_pkey" PRIMARY KEY ("user_id", "tag");



ALTER TABLE ONLY "public"."login_usernames"
    ADD CONSTRAINT "login_usernames_pkey" PRIMARY KEY ("username");



ALTER TABLE ONLY "public"."login_usernames"
    ADD CONSTRAINT "login_usernames_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."pricing_periods"
    ADD CONSTRAINT "pricing_periods_no_overlap" EXCLUDE USING "gist" ("daterange"("start_date", "end_date", '[]'::"text") WITH &&);



ALTER TABLE ONLY "public"."pricing_periods"
    ADD CONSTRAINT "pricing_periods_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pricing_settings"
    ADD CONSTRAINT "pricing_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_booking_id_key" UNIQUE ("booking_id");



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."schedule_overlap_alerts"
    ADD CONSTRAINT "schedule_overlap_alerts_pkey" PRIMARY KEY ("pair_key");



ALTER TABLE ONLY "public"."trip_media"
    ADD CONSTRAINT "trip_media_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."turo_bookings"
    ADD CONSTRAINT "turo_bookings_gmail_message_id_key" UNIQUE ("gmail_message_id");



ALTER TABLE ONLY "public"."turo_bookings"
    ADD CONSTRAINT "turo_bookings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."turo_bookings"
    ADD CONSTRAINT "turo_bookings_turo_trip_id_key" UNIQUE ("turo_trip_id");



CREATE INDEX "admin_changes_car_id_created_at_idx" ON "public"."admin_changes" USING "btree" ("car_id", "created_at" DESC);



CREATE INDEX "booking_additional_drivers_booking_idx" ON "public"."booking_additional_drivers" USING "btree" ("booking_id");



CREATE UNIQUE INDEX "booking_additional_drivers_email_idx" ON "public"."booking_additional_drivers" USING "btree" ("booking_id", "lower"("email"));



CREATE UNIQUE INDEX "booking_additional_drivers_invite_token_idx" ON "public"."booking_additional_drivers" USING "btree" ("invite_token_hash");



CREATE UNIQUE INDEX "booking_additional_drivers_user_idx" ON "public"."booking_additional_drivers" USING "btree" ("booking_id", "user_id") WHERE ("user_id" IS NOT NULL);



CREATE INDEX "booking_charges_booking_idx" ON "public"."booking_charges" USING "btree" ("booking_id", "created_at");



CREATE UNIQUE INDEX "booking_charges_one_deposit_in_flight" ON "public"."booking_charges" USING "btree" ("booking_id") WHERE (("kind" = 'deposit'::"text") AND ("status" = ANY (ARRAY['requires_payment'::"text", 'processing'::"text"])));



CREATE INDEX "booking_extensions_booking_idx" ON "public"."booking_extensions" USING "btree" ("booking_id", "created_at");



CREATE UNIQUE INDEX "booking_extensions_one_open" ON "public"."booking_extensions" USING "btree" ("booking_id") WHERE ("status" = ANY (ARRAY['pending'::"text", 'requested'::"text"]));



CREATE INDEX "booking_extras_booking_idx" ON "public"."booking_extras" USING "btree" ("booking_id");



CREATE UNIQUE INDEX "booking_extras_one_per_trip_idx" ON "public"."booking_extras" USING "btree" ("booking_id", "extra_id") WHERE ("status" <> 'declined'::"text");



CREATE INDEX "booking_extras_pending_idx" ON "public"."booking_extras" USING "btree" ("booking_id") WHERE ("status" = 'requested'::"text");



CREATE INDEX "booking_vehicle_swaps_booking_idx" ON "public"."booking_vehicle_swaps" USING "btree" ("booking_id", "created_at");



CREATE UNIQUE INDEX "customer_blocks_one_active_per_license" ON "public"."customer_blocks" USING "btree" ("license_number") WHERE (("lifted_at" IS NULL) AND ("license_number" IS NOT NULL));



CREATE UNIQUE INDEX "customer_blocks_one_active_per_user" ON "public"."customer_blocks" USING "btree" ("user_id") WHERE (("lifted_at" IS NULL) AND ("user_id" IS NOT NULL));



CREATE INDEX "customer_identities_license_number_idx" ON "public"."customer_identities" USING "btree" ("license_number") WHERE ("license_number" IS NOT NULL);



CREATE INDEX "customer_notes_user_idx" ON "public"."customer_notes" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "idx_blocked_dates_car" ON "public"."car_blocked_dates" USING "btree" ("car_id", "start_date", "end_date");



CREATE INDEX "idx_bookings_availability" ON "public"."bookings" USING "btree" ("car_id", "start_time", "end_time") WHERE (("status" = 'pending'::"public"."booking_status") OR ("status" = 'confirmed'::"public"."booking_status"));



CREATE INDEX "idx_bookings_stripe_pi" ON "public"."bookings" USING "btree" ("stripe_payment_intent_id");



CREATE INDEX "idx_price_overrides_car_date" ON "public"."car_price_overrides" USING "btree" ("car_id", "date");



CREATE INDEX "idx_turo_bookings_car" ON "public"."turo_bookings" USING "btree" ("car_id", "start_time", "end_time");



CREATE INDEX "reviews_car_recent_idx" ON "public"."reviews" USING "btree" ("car_id", "created_at" DESC) WHERE ("removed_at" IS NULL);



CREATE INDEX "reviews_user_idx" ON "public"."reviews" USING "btree" ("user_id");



CREATE INDEX "trip_media_booking_id_created_at_idx" ON "public"."trip_media" USING "btree" ("booking_id", "created_at" DESC);



CREATE UNIQUE INDEX "ux_bookings_stripe_pi" ON "public"."bookings" USING "btree" ("stripe_payment_intent_id") WHERE ("stripe_payment_intent_id" IS NOT NULL);



CREATE OR REPLACE TRIGGER "trg_bookings_guard_status" BEFORE UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."bookings_guard_status"();



CREATE OR REPLACE TRIGGER "trg_profiles_guard_server_columns" BEFORE INSERT OR UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."profiles_guard_server_columns"();



ALTER TABLE ONLY "public"."booking_additional_drivers"
    ADD CONSTRAINT "booking_additional_drivers_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_additional_drivers"
    ADD CONSTRAINT "booking_additional_drivers_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."booking_charges"
    ADD CONSTRAINT "booking_charges_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_charges"
    ADD CONSTRAINT "booking_charges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."booking_charges"
    ADD CONSTRAINT "booking_charges_renews_charge_id_fkey" FOREIGN KEY ("renews_charge_id") REFERENCES "public"."booking_charges"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."booking_extensions"
    ADD CONSTRAINT "booking_extensions_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_extensions"
    ADD CONSTRAINT "booking_extensions_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "public"."booking_charges"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."booking_extensions"
    ADD CONSTRAINT "booking_extensions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."booking_extensions"
    ADD CONSTRAINT "booking_extensions_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."booking_extras"
    ADD CONSTRAINT "booking_extras_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_extras"
    ADD CONSTRAINT "booking_extras_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "public"."booking_charges"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."booking_vehicle_swaps"
    ADD CONSTRAINT "booking_vehicle_swaps_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_car_id_fkey" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."car_blocked_dates"
    ADD CONSTRAINT "car_blocked_dates_car_id_fkey" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."car_price_overrides"
    ADD CONSTRAINT "car_price_overrides_car_id_fkey" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."car_secrets"
    ADD CONSTRAINT "car_secrets_car_id_fkey" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_blocks"
    ADD CONSTRAINT "customer_blocks_matched_block_id_fkey" FOREIGN KEY ("matched_block_id") REFERENCES "public"."customer_blocks"("id");



ALTER TABLE ONLY "public"."customer_identities"
    ADD CONSTRAINT "customer_identities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_notes"
    ADD CONSTRAINT "customer_notes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_tags"
    ADD CONSTRAINT "customer_tags_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."login_usernames"
    ADD CONSTRAINT "login_usernames_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_car_id_fkey" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."trip_media"
    ADD CONSTRAINT "trip_media_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."trip_media"
    ADD CONSTRAINT "trip_media_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."turo_bookings"
    ADD CONSTRAINT "turo_bookings_car_id_fkey" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE CASCADE;



CREATE POLICY "Admins can manage blocked dates" ON "public"."car_blocked_dates" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admins can manage price overrides" ON "public"."car_price_overrides" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admins can manage turo bookings" ON "public"."turo_bookings" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Public cars are viewable by everyone" ON "public"."cars" FOR SELECT USING (true);



CREATE POLICY "Users can view their own bookings" ON "public"."bookings" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Visible reviews are readable by everyone" ON "public"."reviews" FOR SELECT TO "authenticated", "anon" USING (("removed_at" IS NULL));



ALTER TABLE "public"."admin_changes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_additional_drivers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_charges" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_extensions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_extras" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_vehicle_swaps" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bookings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "bookings_admin_all" ON "public"."bookings" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."car_blocked_dates" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."car_price_overrides" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."car_secrets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."cars" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_blocks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_identities" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_notes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."login_usernames" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pricing_periods" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pricing_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "profiles_delete_admin" ON "public"."profiles" FOR DELETE TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "profiles_insert_own_no_admin" ON "public"."profiles" FOR INSERT TO "authenticated" WITH CHECK ((("auth"."uid"() = "id") AND (COALESCE("is_admin", false) = false)));



CREATE POLICY "profiles_select_owner_or_admin" ON "public"."profiles" FOR SELECT TO "authenticated" USING ((("auth"."uid"() = "id") OR "public"."is_admin"()));



CREATE POLICY "profiles_update_admin_any" ON "public"."profiles" FOR UPDATE TO "authenticated" USING ("public"."is_admin"()) WITH CHECK (true);



CREATE POLICY "profiles_update_own" ON "public"."profiles" FOR UPDATE TO "authenticated" USING (("auth"."uid"() = "id")) WITH CHECK ((("auth"."uid"() = "id") AND (NOT ("is_admin" IS DISTINCT FROM ( SELECT "p"."is_admin"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"()))))));



ALTER TABLE "public"."reviews" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."schedule_overlap_alerts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."trip_media" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "trip_media_delete" ON "public"."trip_media" FOR DELETE USING ("public"."can_access_trip_media"("booking_id"));



CREATE POLICY "trip_media_insert" ON "public"."trip_media" FOR INSERT WITH CHECK ("public"."can_access_trip_media"("booking_id"));



CREATE POLICY "trip_media_select" ON "public"."trip_media" FOR SELECT USING ("public"."can_access_trip_media"("booking_id"));



CREATE POLICY "trip_media_update" ON "public"."trip_media" FOR UPDATE USING ("public"."can_access_trip_media"("booking_id")) WITH CHECK ("public"."can_access_trip_media"("booking_id"));



ALTER TABLE "public"."turo_bookings" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."auto_complete_bookings"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."auto_complete_bookings"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."bookings_guard_status"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."bookings_guard_status"() TO "service_role";



GRANT ALL ON FUNCTION "public"."can_access_trip_media"("target_booking_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."can_access_trip_media"("target_booking_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_access_trip_media"("target_booking_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."expire_stale_pending_bookings"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."expire_stale_pending_bookings"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_car_unavailability"("car_id_param" bigint) TO "anon";
GRANT ALL ON FUNCTION "public"."get_car_unavailability"("car_id_param" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_car_unavailability"("car_id_param" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "supabase_auth_admin";



REVOKE ALL ON FUNCTION "public"."handle_user_updated"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_user_updated"() TO "service_role";
GRANT ALL ON FUNCTION "public"."handle_user_updated"() TO "supabase_auth_admin";



GRANT ALL ON FUNCTION "public"."is_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."profiles_guard_server_columns"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profiles_guard_server_columns"() TO "service_role";



GRANT ALL ON TABLE "public"."admin_changes" TO "service_role";



GRANT ALL ON TABLE "public"."booking_additional_drivers" TO "service_role";



GRANT ALL ON TABLE "public"."booking_charges" TO "service_role";



GRANT ALL ON TABLE "public"."booking_extensions" TO "service_role";



GRANT ALL ON TABLE "public"."booking_extras" TO "service_role";



GRANT ALL ON TABLE "public"."booking_vehicle_swaps" TO "service_role";



GRANT ALL ON TABLE "public"."bookings" TO "anon";
GRANT ALL ON TABLE "public"."bookings" TO "authenticated";
GRANT ALL ON TABLE "public"."bookings" TO "service_role";



GRANT ALL ON TABLE "public"."car_blocked_dates" TO "anon";
GRANT ALL ON TABLE "public"."car_blocked_dates" TO "authenticated";
GRANT ALL ON TABLE "public"."car_blocked_dates" TO "service_role";



GRANT ALL ON TABLE "public"."car_price_overrides" TO "anon";
GRANT ALL ON TABLE "public"."car_price_overrides" TO "authenticated";
GRANT ALL ON TABLE "public"."car_price_overrides" TO "service_role";



GRANT ALL ON TABLE "public"."car_secrets" TO "service_role";



GRANT ALL ON TABLE "public"."cars" TO "anon";
GRANT ALL ON TABLE "public"."cars" TO "authenticated";
GRANT ALL ON TABLE "public"."cars" TO "service_role";



GRANT ALL ON SEQUENCE "public"."cars_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."cars_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."cars_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."customer_blocks" TO "service_role";



GRANT ALL ON TABLE "public"."customer_identities" TO "service_role";



GRANT ALL ON TABLE "public"."customer_notes" TO "service_role";



GRANT ALL ON TABLE "public"."customer_tags" TO "service_role";



GRANT ALL ON TABLE "public"."login_usernames" TO "service_role";



GRANT ALL ON TABLE "public"."pricing_periods" TO "service_role";



GRANT ALL ON TABLE "public"."pricing_settings" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."reviews" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("id") ON TABLE "public"."reviews" TO "authenticated";



GRANT SELECT("car_id") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("car_id") ON TABLE "public"."reviews" TO "authenticated";



GRANT SELECT("reviewer_name") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("reviewer_name") ON TABLE "public"."reviews" TO "authenticated";



GRANT SELECT("rating") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("rating") ON TABLE "public"."reviews" TO "authenticated";



GRANT SELECT("body") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("body") ON TABLE "public"."reviews" TO "authenticated";



GRANT SELECT("source") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("source") ON TABLE "public"."reviews" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("created_at") ON TABLE "public"."reviews" TO "authenticated";



GRANT SELECT("edited_at") ON TABLE "public"."reviews" TO "anon";
GRANT SELECT("edited_at") ON TABLE "public"."reviews" TO "authenticated";



GRANT ALL ON TABLE "public"."schedule_overlap_alerts" TO "service_role";



GRANT ALL ON TABLE "public"."trip_media" TO "anon";
GRANT ALL ON TABLE "public"."trip_media" TO "authenticated";
GRANT ALL ON TABLE "public"."trip_media" TO "service_role";



GRANT ALL ON TABLE "public"."turo_bookings" TO "anon";
GRANT ALL ON TABLE "public"."turo_bookings" TO "authenticated";
GRANT ALL ON TABLE "public"."turo_bookings" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







