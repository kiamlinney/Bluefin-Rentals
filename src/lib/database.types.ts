export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      admin_changes: {
        Row: {
          car_id: number | null
          changed_by: string | null
          created_at: string
          field: string
          id: string
          new_value: string | null
          old_value: string | null
        }
        ComputedFields: never
        Insert: {
          car_id?: number | null
          changed_by?: string | null
          created_at?: string
          field: string
          id?: string
          new_value?: string | null
          old_value?: string | null
        }
        Update: {
          car_id?: number | null
          changed_by?: string | null
          created_at?: string
          field?: string
          id?: string
          new_value?: string | null
          old_value?: string | null
        }
        Relationships: []
      }
      booking_additional_drivers: {
        Row: {
          accepted_at: string | null
          booking_id: string
          created_at: string
          created_by: string | null
          date_of_birth: string
          email: string
          full_name: string
          id: string
          invite_sent_at: string | null
          invite_token_hash: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          booking_id: string
          created_at?: string
          created_by?: string | null
          date_of_birth: string
          email: string
          full_name: string
          id?: string
          invite_sent_at?: string | null
          invite_token_hash?: string | null
          user_id?: string | null
        }
        Update: {
          accepted_at?: string | null
          booking_id?: string
          created_at?: string
          created_by?: string | null
          date_of_birth?: string
          email?: string
          full_name?: string
          id?: string
          invite_sent_at?: string | null
          invite_token_hash?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_additional_drivers_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_additional_drivers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_charges: {
        Row: {
          action_email_sent_at: string | null
          amount: number
          amount_captured: number
          amount_refunded: number
          booking_id: string
          capture_before: string | null
          category: string | null
          created_at: string
          created_by: string | null
          description: string
          failure_message: string | null
          id: string
          initiated_by: string
          keep_holding: boolean
          kind: string
          line_items: NonNullable<Json>
          payment_method_id: string | null
          receipt_sent_at: string | null
          refund_id: string | null
          renews_charge_id: string | null
          settled_at: string | null
          status: string
          stripe_payment_intent_id: string | null
          tax_amount: number
          tax_lines: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action_email_sent_at?: string | null
          amount: number
          amount_captured?: number
          amount_refunded?: number
          booking_id: string
          capture_before?: string | null
          category?: string | null
          created_at?: string
          created_by?: string | null
          description: string
          failure_message?: string | null
          id?: string
          initiated_by: string
          keep_holding?: boolean
          kind: string
          line_items?: NonNullable<Json>
          payment_method_id?: string | null
          receipt_sent_at?: string | null
          refund_id?: string | null
          renews_charge_id?: string | null
          settled_at?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          tax_amount?: number
          tax_lines?: NonNullable<Json>
        }
        Update: {
          action_email_sent_at?: string | null
          amount?: number
          amount_captured?: number
          amount_refunded?: number
          booking_id?: string
          capture_before?: string | null
          category?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          failure_message?: string | null
          id?: string
          initiated_by?: string
          keep_holding?: boolean
          kind?: string
          line_items?: NonNullable<Json>
          payment_method_id?: string | null
          receipt_sent_at?: string | null
          refund_id?: string | null
          renews_charge_id?: string | null
          settled_at?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          tax_amount?: number
          tax_lines?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "booking_charges_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_charges_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_charges_renews_charge_id_fkey"
            columns: ["renews_charge_id"]
            isOneToOne: false
            referencedRelation: "booking_charges"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_extensions: {
        Row: {
          amount: number
          booking_id: string
          charge_id: string | null
          created_at: string
          created_by: string | null
          decided_at: string | null
          decided_by: string | null
          from_end_time: string
          id: string
          mode: string
          quote: NonNullable<Json>
          status: string
          to_end_time: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          booking_id: string
          charge_id?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          from_end_time: string
          id?: string
          mode: string
          quote: NonNullable<Json>
          status?: string
          to_end_time: string
        }
        Update: {
          amount?: number
          booking_id?: string
          charge_id?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          from_end_time?: string
          id?: string
          mode?: string
          quote?: NonNullable<Json>
          status?: string
          to_end_time?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_extensions_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_extensions_charge_id_fkey"
            columns: ["charge_id"]
            isOneToOne: false
            referencedRelation: "booking_charges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_extensions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_extensions_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_extras: {
        Row: {
          amount: number
          billing: string
          booking_id: string
          charge_id: string | null
          charged: boolean
          created_at: string
          decided_at: string | null
          extra_id: string
          id: string
          name: string
          quantity: number
          source: string
          status: string
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          amount: number
          billing: string
          booking_id: string
          charge_id?: string | null
          charged?: boolean
          created_at?: string
          decided_at?: string | null
          extra_id: string
          id?: string
          name: string
          quantity: number
          source: string
          status?: string
          unit_price: number
        }
        Update: {
          amount?: number
          billing?: string
          booking_id?: string
          charge_id?: string | null
          charged?: boolean
          created_at?: string
          decided_at?: string | null
          extra_id?: string
          id?: string
          name?: string
          quantity?: number
          source?: string
          status?: string
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "booking_extras_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_extras_charge_id_fkey"
            columns: ["charge_id"]
            isOneToOne: false
            referencedRelation: "booking_charges"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_vehicle_swaps: {
        Row: {
          booking_id: string
          created_at: string
          from_car_id: number
          id: string
          reason: string
          swapped_by: string
          to_car_id: number
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          from_car_id: number
          id?: string
          reason: string
          swapped_by: string
          to_car_id: number
        }
        Update: {
          booking_id?: string
          created_at?: string
          from_car_id?: number
          id?: string
          reason?: string
          swapped_by?: string
          to_car_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "booking_vehicle_swaps_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          admin_notified_at: string | null
          booking_rate: Database["public"]["Enums"]["booking_rate"]
          cancel_notified_at: string | null
          canceled_at: string | null
          canceled_by: string | null
          cancellation_reason: string | null
          cancellation_terms: string | null
          car_id: number
          created_at: string
          deposit_waived_at: string | null
          deposit_waived_by: string | null
          end_time: string
          guest_notified_at: string | null
          id: string
          insurance_id: string | null
          miles_driven: number | null
          payment_method_id: string | null
          pickup_location: string
          post_trip_notified_at: string | null
          price_quote: Json | null
          ready_notified_at: string | null
          refund_id: string | null
          refunded_amount: number | null
          requirements_final_notice_at: string | null
          requirements_overdue_alerted_at: string | null
          requirements_pickup_alerted_at: string | null
          requirements_reminded_at: string | null
          return_notified_at: string | null
          start_time: string
          status: Database["public"]["Enums"]["booking_status"]
          stripe_payment_intent_id: string | null
          total_price: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_notified_at?: string | null
          booking_rate?: Database["public"]["Enums"]["booking_rate"]
          cancel_notified_at?: string | null
          canceled_at?: string | null
          canceled_by?: string | null
          cancellation_reason?: string | null
          cancellation_terms?: string | null
          car_id: number
          created_at?: string
          deposit_waived_at?: string | null
          deposit_waived_by?: string | null
          end_time: string
          guest_notified_at?: string | null
          id?: string
          insurance_id?: string | null
          miles_driven?: number | null
          payment_method_id?: string | null
          pickup_location: string
          post_trip_notified_at?: string | null
          price_quote?: Json | null
          ready_notified_at?: string | null
          refund_id?: string | null
          refunded_amount?: number | null
          requirements_final_notice_at?: string | null
          requirements_overdue_alerted_at?: string | null
          requirements_pickup_alerted_at?: string | null
          requirements_reminded_at?: string | null
          return_notified_at?: string | null
          start_time: string
          status?: Database["public"]["Enums"]["booking_status"]
          stripe_payment_intent_id?: string | null
          total_price: number
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_notified_at?: string | null
          booking_rate?: Database["public"]["Enums"]["booking_rate"]
          cancel_notified_at?: string | null
          canceled_at?: string | null
          canceled_by?: string | null
          cancellation_reason?: string | null
          cancellation_terms?: string | null
          car_id?: number
          created_at?: string
          deposit_waived_at?: string | null
          deposit_waived_by?: string | null
          end_time?: string
          guest_notified_at?: string | null
          id?: string
          insurance_id?: string | null
          miles_driven?: number | null
          payment_method_id?: string | null
          pickup_location?: string
          post_trip_notified_at?: string | null
          price_quote?: Json | null
          ready_notified_at?: string | null
          refund_id?: string | null
          refunded_amount?: number | null
          requirements_final_notice_at?: string | null
          requirements_overdue_alerted_at?: string | null
          requirements_pickup_alerted_at?: string | null
          requirements_reminded_at?: string | null
          return_notified_at?: string | null
          start_time?: string
          status?: Database["public"]["Enums"]["booking_status"]
          stripe_payment_intent_id?: string | null
          total_price?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_car_id_fkey"
            columns: ["car_id"]
            isOneToOne: false
            referencedRelation: "cars"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      car_blocked_dates: {
        Row: {
          car_id: number
          created_at: string | null
          end_date: string
          id: string
          reason: string | null
          start_date: string
        }
        ComputedFields: never
        Insert: {
          car_id: number
          created_at?: string | null
          end_date: string
          id?: string
          reason?: string | null
          start_date: string
        }
        Update: {
          car_id?: number
          created_at?: string | null
          end_date?: string
          id?: string
          reason?: string | null
          start_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "car_blocked_dates_car_id_fkey"
            columns: ["car_id"]
            isOneToOne: false
            referencedRelation: "cars"
            referencedColumns: ["id"]
          },
        ]
      }
      car_price_overrides: {
        Row: {
          car_id: number
          created_at: string | null
          date: string
          id: string
          price: number
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          car_id: number
          created_at?: string | null
          date: string
          id?: string
          price: number
          updated_at?: string | null
        }
        Update: {
          car_id?: number
          created_at?: string | null
          date?: string
          id?: string
          price?: number
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "car_price_overrides_car_id_fkey"
            columns: ["car_id"]
            isOneToOne: false
            referencedRelation: "cars"
            referencedColumns: ["id"]
          },
        ]
      }
      car_secrets: {
        Row: {
          car_id: number
          lockbox_code: string | null
          updated_at: string
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          car_id: number
          lockbox_code?: string | null
          updated_at?: string
          vin?: string | null
        }
        Update: {
          car_id?: number
          lockbox_code?: string | null
          updated_at?: string
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "car_secrets_car_id_fkey"
            columns: ["car_id"]
            isOneToOne: true
            referencedRelation: "cars"
            referencedColumns: ["id"]
          },
        ]
      }
      cars: {
        Row: {
          color: string | null
          created_at: string | null
          distance_fee: number | null
          features: Json | null
          fuel_type: string | null
          gallery_images: string[] | null
          id: number
          image_url: string | null
          is_available: boolean | null
          license_plate: string | null
          make: string
          model: string
          mpg: number | null
          num_seats: number | null
          price_per_day: number
          transmission: string | null
          trim: string | null
          turo_trip_count: number | null
          turo_trip_count_at: string | null
          updated_at: string | null
          year: number
        }
        ComputedFields: never
        Insert: {
          color?: string | null
          created_at?: string | null
          distance_fee?: number | null
          features?: Json | null
          fuel_type?: string | null
          gallery_images?: string[] | null
          id?: never
          image_url?: string | null
          is_available?: boolean | null
          license_plate?: string | null
          make: string
          model: string
          mpg?: number | null
          num_seats?: number | null
          price_per_day: number
          transmission?: string | null
          trim?: string | null
          turo_trip_count?: number | null
          turo_trip_count_at?: string | null
          updated_at?: string | null
          year: number
        }
        Update: {
          color?: string | null
          created_at?: string | null
          distance_fee?: number | null
          features?: Json | null
          fuel_type?: string | null
          gallery_images?: string[] | null
          id?: never
          image_url?: string | null
          is_available?: boolean | null
          license_plate?: string | null
          make?: string
          model?: string
          mpg?: number | null
          num_seats?: number | null
          price_per_day?: number
          transmission?: string | null
          trim?: string | null
          turo_trip_count?: number | null
          turo_trip_count_at?: string | null
          updated_at?: string | null
          year?: number
        }
        Relationships: []
      }
      customer_blocks: {
        Row: {
          blocked_by: string | null
          created_at: string
          id: string
          license_number: string | null
          lift_reason: string | null
          lifted_at: string | null
          lifted_by: string | null
          matched_block_id: string | null
          reason: string
          source: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          blocked_by?: string | null
          created_at?: string
          id?: string
          license_number?: string | null
          lift_reason?: string | null
          lifted_at?: string | null
          lifted_by?: string | null
          matched_block_id?: string | null
          reason: string
          source?: string
          user_id?: string | null
        }
        Update: {
          blocked_by?: string | null
          created_at?: string
          id?: string
          license_number?: string | null
          lift_reason?: string | null
          lifted_at?: string | null
          lifted_by?: string | null
          matched_block_id?: string | null
          reason?: string
          source?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_blocks_matched_block_id_fkey"
            columns: ["matched_block_id"]
            isOneToOne: false
            referencedRelation: "customer_blocks"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_identities: {
        Row: {
          address: Json | null
          dob: string | null
          document_type: string | null
          expiration_date: string | null
          first_name: string | null
          issued_date: string | null
          issuing_country: string | null
          issuing_state: string | null
          last_name: string | null
          license_number: string | null
          livemode: boolean
          sensitive_captured: boolean
          updated_at: string
          user_id: string
          verification_session_id: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          address?: Json | null
          dob?: string | null
          document_type?: string | null
          expiration_date?: string | null
          first_name?: string | null
          issued_date?: string | null
          issuing_country?: string | null
          issuing_state?: string | null
          last_name?: string | null
          license_number?: string | null
          livemode?: boolean
          sensitive_captured?: boolean
          updated_at?: string
          user_id: string
          verification_session_id: string
          verified_at?: string | null
        }
        Update: {
          address?: Json | null
          dob?: string | null
          document_type?: string | null
          expiration_date?: string | null
          first_name?: string | null
          issued_date?: string | null
          issuing_country?: string | null
          issuing_state?: string | null
          last_name?: string | null
          license_number?: string | null
          livemode?: boolean
          sensitive_captured?: boolean
          updated_at?: string
          user_id?: string
          verification_session_id?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_identities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_insurance: {
        Row: {
          company: string
          contact_name: string | null
          contact_phone: string
          created_at: string
          document_paths: string[]
          id: string
          owner_document_path: string | null
          policy_end_date: string | null
          policy_number: string
          proof_kind: string
          rejection_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          submitted_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company: string
          contact_name?: string | null
          contact_phone: string
          created_at?: string
          document_paths?: string[]
          id?: string
          owner_document_path?: string | null
          policy_end_date?: string | null
          policy_number: string
          proof_kind: string
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_by?: string | null
          user_id: string
        }
        Update: {
          company?: string
          contact_name?: string | null
          contact_phone?: string
          created_at?: string
          document_paths?: string[]
          id?: string
          owner_document_path?: string | null
          policy_end_date?: string | null
          policy_number?: string
          proof_kind?: string
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_insurance_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_notes: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_notes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_tags: {
        Row: {
          created_at: string
          tag: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          tag: string
          user_id: string
        }
        Update: {
          created_at?: string
          tag?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_tags_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      login_usernames: {
        Row: {
          created_at: string
          user_id: string
          username: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          user_id: string
          username: string
        }
        Update: {
          created_at?: string
          user_id?: string
          username?: string
        }
        Relationships: []
      }
      pricing_periods: {
        Row: {
          created_at: string
          created_by: string | null
          end_date: string
          id: string
          kind: string
          label: string
          start_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          end_date: string
          id?: string
          kind: string
          label: string
          start_date: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          end_date?: string
          id?: string
          kind?: string
          label?: string
          start_date?: string
        }
        Relationships: []
      }
      pricing_settings: {
        Row: {
          busy_multiplier: number
          id: boolean
          slow_multiplier: number
          updated_at: string
          updated_by: string | null
          weekend_days: number[]
          weekend_multiplier: number
        }
        ComputedFields: never
        Insert: {
          busy_multiplier?: number
          id?: boolean
          slow_multiplier?: number
          updated_at?: string
          updated_by?: string | null
          weekend_days?: number[]
          weekend_multiplier?: number
        }
        Update: {
          busy_multiplier?: number
          id?: boolean
          slow_multiplier?: number
          updated_at?: string
          updated_by?: string | null
          weekend_days?: number[]
          weekend_multiplier?: number
        }
        Relationships: []
      }
      profiles: {
        Row: {
          address: string | null
          city: string | null
          created_at: string | null
          date_of_birth: string | null
          email: string | null
          full_name: string | null
          id: string
          identity_verified: boolean | null
          identity_verified_at: string | null
          is_admin: boolean | null
          num_trips: number | null
          phone: string | null
          state: string | null
          stripe_customer_id: string | null
          stripe_identity_session_id: string | null
          zip: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          city?: string | null
          created_at?: string | null
          date_of_birth?: string | null
          email?: string | null
          full_name?: string | null
          id: string
          identity_verified?: boolean | null
          identity_verified_at?: string | null
          is_admin?: boolean | null
          num_trips?: number | null
          phone?: string | null
          state?: string | null
          stripe_customer_id?: string | null
          stripe_identity_session_id?: string | null
          zip?: string | null
        }
        Update: {
          address?: string | null
          city?: string | null
          created_at?: string | null
          date_of_birth?: string | null
          email?: string | null
          full_name?: string | null
          id?: string
          identity_verified?: boolean | null
          identity_verified_at?: string | null
          is_admin?: boolean | null
          num_trips?: number | null
          phone?: string | null
          state?: string | null
          stripe_customer_id?: string | null
          stripe_identity_session_id?: string | null
          zip?: string | null
        }
        Relationships: []
      }
      rental_agreements: {
        Row: {
          booking_id: string
          created_at: string
          created_by: string | null
          driver_id: string | null
          fields: NonNullable<Json>
          id: string
          insurance_id: string | null
          kind: string
          pdf_path: string
          pdf_sha256: string
          role: string
          signed_at: string | null
          signed_name: string | null
          signer_ip: string | null
          signer_user_agent: string | null
          signer_user_id: string
          terms_version: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          created_by?: string | null
          driver_id?: string | null
          fields: NonNullable<Json>
          id?: string
          insurance_id?: string | null
          kind: string
          pdf_path: string
          pdf_sha256: string
          role: string
          signed_at?: string | null
          signed_name?: string | null
          signer_ip?: string | null
          signer_user_agent?: string | null
          signer_user_id: string
          terms_version: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          created_by?: string | null
          driver_id?: string | null
          fields?: NonNullable<Json>
          id?: string
          insurance_id?: string | null
          kind?: string
          pdf_path?: string
          pdf_sha256?: string
          role?: string
          signed_at?: string | null
          signed_name?: string | null
          signer_ip?: string | null
          signer_user_agent?: string | null
          signer_user_id?: string
          terms_version?: string
        }
        Relationships: [
          {
            foreignKeyName: "rental_agreements_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      reviews: {
        Row: {
          body: string
          booking_id: string | null
          car_id: number
          created_at: string
          edited_at: string | null
          id: string
          rating: number
          removed_at: string | null
          reviewer_name: string
          source: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          body: string
          booking_id?: string | null
          car_id: number
          created_at?: string
          edited_at?: string | null
          id?: string
          rating: number
          removed_at?: string | null
          reviewer_name: string
          source?: string
          user_id?: string | null
        }
        Update: {
          body?: string
          booking_id?: string | null
          car_id?: number
          created_at?: string
          edited_at?: string | null
          id?: string
          rating?: number
          removed_at?: string | null
          reviewer_name?: string
          source?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_car_id_fkey"
            columns: ["car_id"]
            isOneToOne: false
            referencedRelation: "cars"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_overlap_alerts: {
        Row: {
          car_id: number
          notified_at: string
          pair_key: string
        }
        ComputedFields: never
        Insert: {
          car_id: number
          notified_at?: string
          pair_key: string
        }
        Update: {
          car_id?: number
          notified_at?: string
          pair_key?: string
        }
        Relationships: []
      }
      trip_inspections: {
        Row: {
          booking_id: string
          car_id: number
          damage_notes: string | null
          fuel: string
          id: string
          kind: string
          odometer: number
          recorded_at: string
          recorded_by: string
          returned_at: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          car_id: number
          damage_notes?: string | null
          fuel: string
          id?: string
          kind: string
          odometer: number
          recorded_at?: string
          recorded_by: string
          returned_at?: string | null
        }
        Update: {
          booking_id?: string
          car_id?: number
          damage_notes?: string | null
          fuel?: string
          id?: string
          kind?: string
          odometer?: number
          recorded_at?: string
          recorded_by?: string
          returned_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trip_inspections_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      trip_media: {
        Row: {
          booking_id: string
          caption: string | null
          created_at: string
          duration_seconds: number | null
          height: number | null
          id: string
          kind: string
          mime_type: string
          size_bytes: number
          storage_path: string
          thumb_path: string | null
          uploaded_by: string | null
          width: number | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          caption?: string | null
          created_at?: string
          duration_seconds?: number | null
          height?: number | null
          id?: string
          kind: string
          mime_type: string
          size_bytes: number
          storage_path: string
          thumb_path?: string | null
          uploaded_by?: string | null
          width?: number | null
        }
        Update: {
          booking_id?: string
          caption?: string | null
          created_at?: string
          duration_seconds?: number | null
          height?: number | null
          id?: string
          kind?: string
          mime_type?: string
          size_bytes?: number
          storage_path?: string
          thumb_path?: string | null
          uploaded_by?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "trip_media_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_media_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      turo_bookings: {
        Row: {
          car_id: number
          email_sent_at: string | null
          end_time: string
          gmail_message_id: string
          id: string
          raw_subject: string | null
          renter_name: string | null
          start_time: string
          swap_accepted_at: string | null
          swap_car_confirmed_at: string | null
          synced_at: string | null
          turo_trip_id: string | null
        }
        ComputedFields: never
        Insert: {
          car_id: number
          email_sent_at?: string | null
          end_time: string
          gmail_message_id: string
          id?: string
          raw_subject?: string | null
          renter_name?: string | null
          start_time: string
          swap_accepted_at?: string | null
          swap_car_confirmed_at?: string | null
          synced_at?: string | null
          turo_trip_id?: string | null
        }
        Update: {
          car_id?: number
          email_sent_at?: string | null
          end_time?: string
          gmail_message_id?: string
          id?: string
          raw_subject?: string | null
          renter_name?: string | null
          start_time?: string
          swap_accepted_at?: string | null
          swap_car_confirmed_at?: string | null
          synced_at?: string | null
          turo_trip_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "turo_bookings_car_id_fkey"
            columns: ["car_id"]
            isOneToOne: false
            referencedRelation: "cars"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      auto_complete_bookings: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      can_access_trip_media: {
        Args: { target_booking_id: string }
        Returns: boolean
      }
      expire_stale_pending_bookings: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      get_car_unavailability: {
        Args: { car_id_param: number }
        Returns: {
          end_time: string
          start_time: string
        }[]
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
    }
    Enums: {
      booking_rate: "non-refundable" | "refundable"
      booking_status:
        | "pending"
        | "confirmed"
        | "failed"
        | "canceled"
        | "completed"
        | "expired"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      booking_rate: ["non-refundable", "refundable"],
      booking_status: [
        "pending",
        "confirmed",
        "failed",
        "canceled",
        "completed",
        "expired",
      ],
    },
  },
} as const
