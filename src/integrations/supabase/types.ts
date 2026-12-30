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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          new_data: Json | null
          old_data: Json | null
          organization_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          organization_id?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          organization_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_items: {
        Row: {
          amount: number
          billing_record_id: string
          created_at: string
          description: string
          id: string
          item_type: string
          meter_reading_id: string | null
          organization_id: string | null
          quantity: number
          unit_price: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          billing_record_id: string
          created_at?: string
          description?: string
          id?: string
          item_type: string
          meter_reading_id?: string | null
          organization_id?: string | null
          quantity?: number
          unit_price?: number
          updated_at?: string
        }
        Update: {
          amount?: number
          billing_record_id?: string
          created_at?: string
          description?: string
          id?: string
          item_type?: string
          meter_reading_id?: string | null
          organization_id?: string | null
          quantity?: number
          unit_price?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_items_billing_record_id_fkey"
            columns: ["billing_record_id"]
            isOneToOne: false
            referencedRelation: "billing_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_items_meter_reading_id_fkey"
            columns: ["meter_reading_id"]
            isOneToOne: false
            referencedRelation: "meter_readings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_records: {
        Row: {
          amount_paid: number
          applied_rates: NonNullable<Json>
          assignment_id: string | null
          balance: number | null
          bill_number: string
          billing_period: string
          coverage_month: string
          created_at: string
          due_date: string | null
          electricity_amount: number
          garbage_disposal_amount: number
          heads_count: number
          id: string
          kwh_used: number | null
          meter_end: number | null
          meter_start: number | null
          month_number: number | null
          notes: string
          organization_id: string | null
          other_amount: number
          period_end: string | null
          period_start: string | null
          previous_balance: number
          rent_amount: number
          renter_id: string
          room_id: string
          status: string
          total_amount: number
          updated_at: string
          water_amount: number
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number
          applied_rates?: NonNullable<Json>
          assignment_id?: string | null
          balance?: never
          bill_number: string
          billing_period: string
          coverage_month?: string
          created_at?: string
          due_date?: string | null
          electricity_amount?: number
          garbage_disposal_amount?: number
          heads_count?: number
          id?: string
          kwh_used?: number | null
          meter_end?: number | null
          meter_start?: number | null
          month_number?: number | null
          notes?: string
          organization_id?: string | null
          other_amount?: number
          period_end?: string | null
          period_start?: string | null
          previous_balance?: number
          rent_amount?: number
          renter_id: string
          room_id: string
          status?: string
          total_amount?: number
          updated_at?: string
          water_amount?: number
        }
        Update: {
          amount_paid?: number
          applied_rates?: NonNullable<Json>
          assignment_id?: string | null
          balance?: never
          bill_number?: string
          billing_period?: string
          coverage_month?: string
          created_at?: string
          due_date?: string | null
          electricity_amount?: number
          garbage_disposal_amount?: number
          heads_count?: number
          id?: string
          kwh_used?: number | null
          meter_end?: number | null
          meter_start?: number | null
          month_number?: number | null
          notes?: string
          organization_id?: string | null
          other_amount?: number
          period_end?: string | null
          period_start?: string | null
          previous_balance?: number
          rent_amount?: number
          renter_id?: string
          room_id?: string
          status?: string
          total_amount?: number
          updated_at?: string
          water_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "billing_records_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "room_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_records_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_records_renter_id_fkey"
            columns: ["renter_id"]
            isOneToOne: false
            referencedRelation: "renters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_records_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      electricity_meters: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          meter_number: string
          notes: string
          organization_id: string | null
          room_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          meter_number: string
          notes?: string
          organization_id?: string | null
          room_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          meter_number?: string
          notes?: string
          organization_id?: string | null
          room_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "electricity_meters_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "electricity_meters_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: true
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      license_activations: {
        Row: {
          attempted_email: string | null
          created_at: string
          error_message: string | null
          id: string
          license_id: string | null
          metadata: NonNullable<Json>
          organization_id: string | null
          result: string
        }
        ComputedFields: never
        Insert: {
          attempted_email?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          license_id?: string | null
          metadata?: NonNullable<Json>
          organization_id?: string | null
          result: string
        }
        Update: {
          attempted_email?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          license_id?: string | null
          metadata?: NonNullable<Json>
          organization_id?: string | null
          result?: string
        }
        Relationships: [
          {
            foreignKeyName: "license_activations_license_id_fkey"
            columns: ["license_id"]
            isOneToOne: false
            referencedRelation: "licenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "license_activations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      license_audit_logs: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string
          details: NonNullable<Json>
          id: string
          license_id: string | null
          organization_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          license_id?: string | null
          organization_id?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          license_id?: string | null
          organization_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "license_audit_logs_license_id_fkey"
            columns: ["license_id"]
            isOneToOne: false
            referencedRelation: "licenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "license_audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      licenses: {
        Row: {
          activated_at: string | null
          boarding_house_name: string
          created_at: string
          customer_name: string
          expires_at: string | null
          id: string
          issued_at: string
          issued_by: string | null
          license_key_hash: string
          license_key_hint: string
          license_signature: string
          license_type: Database["public"]["Enums"]["license_type_enum"]
          organization_id: string | null
          registered_email: string
          revoked_at: string | null
          revoked_reason: string | null
          status: Database["public"]["Enums"]["license_status_enum"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          boarding_house_name: string
          created_at?: string
          customer_name: string
          expires_at?: string | null
          id?: string
          issued_at?: string
          issued_by?: string | null
          license_key_hash: string
          license_key_hint: string
          license_signature: string
          license_type: Database["public"]["Enums"]["license_type_enum"]
          organization_id?: string | null
          registered_email: string
          revoked_at?: string | null
          revoked_reason?: string | null
          status?: Database["public"]["Enums"]["license_status_enum"]
          updated_at?: string
        }
        Update: {
          activated_at?: string | null
          boarding_house_name?: string
          created_at?: string
          customer_name?: string
          expires_at?: string | null
          id?: string
          issued_at?: string
          issued_by?: string | null
          license_key_hash?: string
          license_key_hint?: string
          license_signature?: string
          license_type?: Database["public"]["Enums"]["license_type_enum"]
          organization_id?: string | null
          registered_email?: string
          revoked_at?: string | null
          revoked_reason?: string | null
          status?: Database["public"]["Enums"]["license_status_enum"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "licenses_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      meter_readings: {
        Row: {
          amount: number
          billing_period: string
          consumption_kwh: number | null
          created_at: string
          current_reading: number
          id: string
          meter_id: string
          notes: string
          organization_id: string | null
          previous_reading: number
          rate_per_kwh: number
          reading_date: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          billing_period: string
          consumption_kwh?: never
          created_at?: string
          current_reading: number
          id?: string
          meter_id: string
          notes?: string
          organization_id?: string | null
          previous_reading: number
          rate_per_kwh: number
          reading_date: string
          updated_at?: string
        }
        Update: {
          amount?: number
          billing_period?: string
          consumption_kwh?: never
          created_at?: string
          current_reading?: number
          id?: string
          meter_id?: string
          notes?: string
          organization_id?: string | null
          previous_reading?: number
          rate_per_kwh?: number
          reading_date?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meter_readings_meter_id_fkey"
            columns: ["meter_id"]
            isOneToOne: false
            referencedRelation: "electricity_meters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meter_readings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_logs: {
        Row: {
          billing_record_id: string | null
          channel: string
          created_at: string
          error: string | null
          id: string
          is_read: boolean
          message: string
          notification_type: string
          organization_id: string | null
          renter_id: string | null
          sent_at: string | null
          status: string
          subject: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          billing_record_id?: string | null
          channel?: string
          created_at?: string
          error?: string | null
          id?: string
          is_read?: boolean
          message?: string
          notification_type?: string
          organization_id?: string | null
          renter_id?: string | null
          sent_at?: string | null
          status?: string
          subject?: string
          updated_at?: string
        }
        Update: {
          billing_record_id?: string | null
          channel?: string
          created_at?: string
          error?: string | null
          id?: string
          is_read?: boolean
          message?: string
          notification_type?: string
          organization_id?: string | null
          renter_id?: string | null
          sent_at?: string | null
          status?: string
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_logs_billing_record_id_fkey"
            columns: ["billing_record_id"]
            isOneToOne: false
            referencedRelation: "billing_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_logs_renter_id_fkey"
            columns: ["renter_id"]
            isOneToOne: false
            referencedRelation: "renters"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          id: string
          organization_id: string
          role: Database["public"]["Enums"]["org_member_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          organization_id: string
          role?: Database["public"]["Enums"]["org_member_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string
          role?: Database["public"]["Enums"]["org_member_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          active_license_id: string | null
          created_at: string
          id: string
          is_legacy_owner: boolean
          name: string
          owner_email: string
          owner_user_id: string
          payment_series_counter: number
          payment_series_year: number
          trial_created_at: string
          trial_end_at: string | null
          trial_start_at: string | null
          trial_status: Database["public"]["Enums"]["trial_status_type"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active_license_id?: string | null
          created_at?: string
          id?: string
          is_legacy_owner?: boolean
          name: string
          owner_email?: string
          owner_user_id: string
          payment_series_counter?: number
          payment_series_year?: number
          trial_created_at?: string
          trial_end_at?: string | null
          trial_start_at?: string | null
          trial_status?: Database["public"]["Enums"]["trial_status_type"]
          updated_at?: string
        }
        Update: {
          active_license_id?: string | null
          created_at?: string
          id?: string
          is_legacy_owner?: boolean
          name?: string
          owner_email?: string
          owner_user_id?: string
          payment_series_counter?: number
          payment_series_year?: number
          trial_created_at?: string
          trial_end_at?: string | null
          trial_start_at?: string | null
          trial_status?: Database["public"]["Enums"]["trial_status_type"]
          updated_at?: string
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount: number
          billing_record_id: string
          created_at: string
          id: string
          method: string
          notes: string
          organization_id: string | null
          payment_date: string
          payment_series: string | null
          received_by: string | null
          reference_number: string
          renter_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          billing_record_id: string
          created_at?: string
          id?: string
          method?: string
          notes?: string
          organization_id?: string | null
          payment_date?: string
          payment_series?: string | null
          received_by?: string | null
          reference_number?: string
          renter_id: string
          updated_at?: string
        }
        Update: {
          amount?: number
          billing_record_id?: string
          created_at?: string
          id?: string
          method?: string
          notes?: string
          organization_id?: string | null
          payment_date?: string
          payment_series?: string | null
          received_by?: string | null
          reference_number?: string
          renter_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_billing_record_id_fkey"
            columns: ["billing_record_id"]
            isOneToOne: false
            referencedRelation: "billing_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_received_by_fkey"
            columns: ["received_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_renter_id_fkey"
            columns: ["renter_id"]
            isOneToOne: false
            referencedRelation: "renters"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admins: {
        Row: {
          created_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      platform_settings: {
        Row: {
          business_name: string
          id: string
          singleton: boolean
          support_email: string
          support_facebook: string
          support_instructions: string
          support_phone: string
          support_website: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          business_name?: string
          id?: string
          singleton?: boolean
          support_email?: string
          support_facebook?: string
          support_instructions?: string
          support_phone?: string
          support_website?: string
          updated_at?: string
        }
        Update: {
          business_name?: string
          id?: string
          singleton?: boolean
          support_email?: string
          support_facebook?: string
          support_instructions?: string
          support_phone?: string
          support_website?: string
          updated_at?: string
        }
        Relationships: []
      }
      pricing_adjustments: {
        Row: {
          amount: number
          coverage_month: string
          created_at: string
          created_by: string | null
          effectivity_date: string
          id: string
          notes: string
          organization_id: string | null
          pricing_type: string
          status: string
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          coverage_month?: string
          created_at?: string
          created_by?: string | null
          effectivity_date: string
          id?: string
          notes?: string
          organization_id?: string | null
          pricing_type: string
          status?: string
          unit?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          coverage_month?: string
          created_at?: string
          created_by?: string | null
          effectivity_date?: string
          id?: string
          notes?: string
          organization_id?: string | null
          pricing_type?: string
          status?: string
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pricing_adjustments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          full_name: string
          id: string
          mobile: string
          organization_id: string | null
          theme: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string
          full_name?: string
          id: string
          mobile?: string
          organization_id?: string | null
          theme?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          mobile?: string
          organization_id?: string | null
          theme?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      receipts: {
        Row: {
          amount: number
          billing_record_id: string
          created_at: string
          id: string
          is_void: boolean
          issued_at: string
          organization_id: string | null
          payment_id: string
          receipt_number: string
          renter_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          billing_record_id: string
          created_at?: string
          id?: string
          is_void?: boolean
          issued_at?: string
          organization_id?: string | null
          payment_id: string
          receipt_number: string
          renter_id: string
          updated_at?: string
        }
        Update: {
          amount?: number
          billing_record_id?: string
          created_at?: string
          id?: string
          is_void?: boolean
          issued_at?: string
          organization_id?: string | null
          payment_id?: string
          receipt_number?: string
          renter_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "receipts_billing_record_id_fkey"
            columns: ["billing_record_id"]
            isOneToOne: false
            referencedRelation: "billing_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "receipts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "receipts_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "receipts_renter_id_fkey"
            columns: ["renter_id"]
            isOneToOne: false
            referencedRelation: "renters"
            referencedColumns: ["id"]
          },
        ]
      }
      renters: {
        Row: {
          created_at: string
          email: string
          emergency_contact_mobile: string
          emergency_contact_name: string
          full_name: string
          home_address: string
          id: string
          id_number: string
          id_type: string
          mobile: string
          notes: string
          organization_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string
          emergency_contact_mobile?: string
          emergency_contact_name?: string
          full_name: string
          home_address?: string
          id?: string
          id_number?: string
          id_type?: string
          mobile?: string
          notes?: string
          organization_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          emergency_contact_mobile?: string
          emergency_contact_name?: string
          full_name?: string
          home_address?: string
          id?: string
          id_number?: string
          id_type?: string
          mobile?: string
          notes?: string
          organization_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "renters_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      room_assignments: {
        Row: {
          advance_payment_amount: number
          advance_payment_date: string | null
          created_at: string
          deposit_amount: number
          end_date: string | null
          id: string
          monthly_rent: number
          notes: string
          organization_id: string | null
          renter_id: string
          room_id: string
          security_deposit_date: string | null
          start_date: string
          starting_meter_kwh: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          advance_payment_amount?: number
          advance_payment_date?: string | null
          created_at?: string
          deposit_amount?: number
          end_date?: string | null
          id?: string
          monthly_rent?: number
          notes?: string
          organization_id?: string | null
          renter_id: string
          room_id: string
          security_deposit_date?: string | null
          start_date?: string
          starting_meter_kwh?: number
          status?: string
          updated_at?: string
        }
        Update: {
          advance_payment_amount?: number
          advance_payment_date?: string | null
          created_at?: string
          deposit_amount?: number
          end_date?: string | null
          id?: string
          monthly_rent?: number
          notes?: string
          organization_id?: string | null
          renter_id?: string
          room_id?: string
          security_deposit_date?: string | null
          start_date?: string
          starting_meter_kwh?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_assignments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_assignments_renter_id_fkey"
            columns: ["renter_id"]
            isOneToOne: false
            referencedRelation: "renters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_assignments_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      room_fund_transactions: {
        Row: {
          amount: number
          assignment_id: string
          billing_record_id: string | null
          created_at: string
          created_by: string | null
          fund_type: string
          id: string
          notes: string
          organization_id: string | null
          payment_id: string | null
          renter_id: string
          room_id: string
          transaction_date: string
          transaction_type: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          assignment_id: string
          billing_record_id?: string | null
          created_at?: string
          created_by?: string | null
          fund_type: string
          id?: string
          notes?: string
          organization_id?: string | null
          payment_id?: string | null
          renter_id: string
          room_id: string
          transaction_date: string
          transaction_type: string
        }
        Update: {
          amount?: number
          assignment_id?: string
          billing_record_id?: string | null
          created_at?: string
          created_by?: string | null
          fund_type?: string
          id?: string
          notes?: string
          organization_id?: string | null
          payment_id?: string | null
          renter_id?: string
          room_id?: string
          transaction_date?: string
          transaction_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_fund_transactions_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "room_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_fund_transactions_billing_record_id_fkey"
            columns: ["billing_record_id"]
            isOneToOne: false
            referencedRelation: "billing_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_fund_transactions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_fund_transactions_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_fund_transactions_renter_id_fkey"
            columns: ["renter_id"]
            isOneToOne: false
            referencedRelation: "renters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_fund_transactions_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      rooms: {
        Row: {
          created_at: string
          description: string
          id: string
          max_occupants: number
          monthly_rent: number
          notes: string
          organization_id: string | null
          room_number: string
          status: Database["public"]["Enums"]["room_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string
          id?: string
          max_occupants?: number
          monthly_rent?: number
          notes?: string
          organization_id?: string | null
          room_number: string
          status?: Database["public"]["Enums"]["room_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          max_occupants?: number
          monthly_rent?: number
          notes?: string
          organization_id?: string | null
          room_number?: string
          status?: Database["public"]["Enums"]["room_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rooms_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      system_settings: {
        Row: {
          address: string
          boarding_house_name: string
          created_at: string
          currency: string
          electricity_rate: number
          gcash_account_name: string
          gcash_enabled: boolean
          gcash_mobile_number: string
          gcash_qr_path: string
          id: string
          organization_id: string | null
          owner_email: string
          owner_mobile: string
          owner_name: string
          receipt_footer: string
          singleton: boolean
          timezone: string
          updated_at: string
          water_billing_mode: string
          water_rate: number
        }
        ComputedFields: never
        Insert: {
          address?: string
          boarding_house_name?: string
          created_at?: string
          currency?: string
          electricity_rate?: number
          gcash_account_name?: string
          gcash_enabled?: boolean
          gcash_mobile_number?: string
          gcash_qr_path?: string
          id?: string
          organization_id?: string | null
          owner_email?: string
          owner_mobile?: string
          owner_name?: string
          receipt_footer?: string
          singleton?: boolean
          timezone?: string
          updated_at?: string
          water_billing_mode?: string
          water_rate?: number
        }
        Update: {
          address?: string
          boarding_house_name?: string
          created_at?: string
          currency?: string
          electricity_rate?: number
          gcash_account_name?: string
          gcash_enabled?: boolean
          gcash_mobile_number?: string
          gcash_qr_path?: string
          id?: string
          organization_id?: string | null
          owner_email?: string
          owner_mobile?: string
          owner_name?: string
          receipt_footer?: string
          singleton?: boolean
          timezone?: string
          updated_at?: string
          water_billing_mode?: string
          water_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "system_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      utility_rates: {
        Row: {
          created_at: string
          effective_from: string
          id: string
          notes: string
          organization_id: string | null
          rate: number
          unit: string
          updated_at: string
          utility_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          effective_from: string
          id?: string
          notes?: string
          organization_id?: string | null
          rate: number
          unit?: string
          updated_at?: string
          utility_type: string
        }
        Update: {
          created_at?: string
          effective_from?: string
          id?: string
          notes?: string
          organization_id?: string | null
          rate?: number
          unit?: string
          updated_at?: string
          utility_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "utility_rates_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      current_organization_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      ensure_owner_organization: {
        Args: { p_boarding_house_name?: string }
        Returns: Json
      }
      get_access_status: { Args: Record<PropertyKey, never>; Returns: Json }
      get_dashboard: { Args: Record<PropertyKey, never>; Returns: Json }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_org_member: {
        Args: { _org_id: string; _user_id: string }
        Returns: boolean
      }
      is_org_owner: {
        Args: { _org_id: string; _user_id: string }
        Returns: boolean
      }
      is_platform_admin: { Args: { _user_id: string }; Returns: boolean }
      next_payment_series: { Args: Record<PropertyKey, never>; Returns: string }
      owner_exists: { Args: Record<PropertyKey, never>; Returns: boolean }
      reset_all_business_data: {
        Args: { p_confirmation: string }
        Returns: Json
      }
      save_room: {
        Args: {
          p_description: string
          p_id: string
          p_max_occupants: number
          p_meter_number: string
          p_monthly_rent: number
          p_notes: string
          p_room_number: string
          p_status: Database["public"]["Enums"]["room_status"]
        }
        Returns: string
      }
    }
    Enums: {
      app_role: "owner"
      license_status_enum:
        | "issued"
        | "active"
        | "expired"
        | "revoked"
        | "renewed"
      license_type_enum: "one_year" | "lifetime"
      org_member_role: "owner" | "staff"
      room_status: "vacant" | "occupied" | "maintenance"
      trial_status_type:
        | "pending_verification"
        | "active"
        | "expired"
        | "converted"
        | "suspended"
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
      app_role: ["owner"],
      license_status_enum: [
        "issued",
        "active",
        "expired",
        "revoked",
        "renewed",
      ],
      license_type_enum: ["one_year", "lifetime"],
      org_member_role: ["owner", "staff"],
      room_status: ["vacant", "occupied", "maintenance"],
      trial_status_type: [
        "pending_verification",
        "active",
        "expired",
        "converted",
        "suspended",
      ],
    },
  },
} as const
