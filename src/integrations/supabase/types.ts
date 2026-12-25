// MIGRATION-DERIVED TYPES (not generated from a live Supabase project).
// Source: supabase/migrations + supabase/production-release/production-bundle.sql (S0-S14) + the organization
// migration (H2), applied to an isolated local PostgreSQL and introspected by scripts/generateMigrationTypes.mjs.
// Columns marked live-only exist in the live schema but in no migration; they are carried over from
// supabase/production-release/live-types-baseline.txt (the previous generated file) so nothing is silently dropped.
// Replace with `supabase gen types typescript --project-id <sandbox>` when an authorized Sandbox exists.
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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      affiliate_clicks: {
        Row: {
          id: string
          code: string
          landing_path: string | null
          utm_source: string | null
          created_at: string
        }
        Insert: {
          id?: string
          code: string
          landing_path?: string | null
          utm_source?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          code?: string
          landing_path?: string | null
          utm_source?: string | null
          created_at?: string
        }
        Relationships: []
      }
      affiliate_codes: {
        Row: {
          id: string
          code: string
          owner_email: string
          owner_name: string | null
          commission_pct: number
          total_referrals: number
          total_revenue_usd: number
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          code: string
          owner_email: string
          owner_name?: string | null
          commission_pct?: number
          total_referrals?: number
          total_revenue_usd?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          code?: string
          owner_email?: string
          owner_name?: string | null
          commission_pct?: number
          total_referrals?: number
          total_revenue_usd?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      affiliate_commissions: {
        Row: {
          id: string
          partner_id: string
          referred_user_id: string | null
          ls_subscription_id: string | null
          ls_invoice_id: string | null
          source_event: string
          invoice_usd: number
          commission_usd: number
          commission_pct: number
          period_start: string | null
          status: string
          created_at: string
        }
        Insert: {
          id?: string
          partner_id: string
          referred_user_id?: string | null
          ls_subscription_id?: string | null
          ls_invoice_id?: string | null
          source_event: string
          invoice_usd?: number
          commission_usd?: number
          commission_pct?: number
          period_start?: string | null
          status?: string
          created_at?: string
        }
        Update: {
          id?: string
          partner_id?: string
          referred_user_id?: string | null
          ls_subscription_id?: string | null
          ls_invoice_id?: string | null
          source_event?: string
          invoice_usd?: number
          commission_usd?: number
          commission_pct?: number
          period_start?: string | null
          status?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_commissions_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "affiliate_partners"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_partners: {
        Row: {
          id: string
          user_id: string
          code: string
          commission_pct: number
          payout_mode: string
          status: string
          lemon_affiliate_id: string | null
          total_clicks: number
          total_signups: number
          total_paid_referrals: number
          lifetime_commission_usd: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          code: string
          commission_pct?: number
          payout_mode?: string
          status?: string
          lemon_affiliate_id?: string | null
          total_clicks?: number
          total_signups?: number
          total_paid_referrals?: number
          lifetime_commission_usd?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          code?: string
          commission_pct?: number
          payout_mode?: string
          status?: string
          lemon_affiliate_id?: string | null
          total_clicks?: number
          total_signups?: number
          total_paid_referrals?: number
          lifetime_commission_usd?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      agency_knowledge_base: {
        Row: {
          id: string
          user_id: string
          title: string
          content: string
          category: string
          created_at: string
          metadata: Json | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          title: string
          content: string
          category?: string
          created_at?: string
          metadata?: Json | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          title?: string
          content?: string
          category?: string
          created_at?: string
          metadata?: Json | null
          updated_at?: string | null
        }
        Relationships: []
      }
      ai_action_ledger: {
        Row: {
          id: string
          user_id: string
          request_id: string
          kind: string
          source: string
          amount: number
          status: string
          created_at: string
          settled_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          request_id: string
          kind: string
          source: string
          amount: number
          status?: string
          created_at?: string
          settled_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          request_id?: string
          kind?: string
          source?: string
          amount?: number
          status?: string
          created_at?: string
          settled_at?: string | null
        }
        Relationships: []
      }
      application_outcomes: {
        Row: {
          id: string
          user_id: string
          application_id: string
          outcome: string
          ats_score_at_apply: number | null
          interview_invited: boolean
          offer_received: boolean
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          application_id: string
          outcome?: string
          ats_score_at_apply?: number | null
          interview_invited?: boolean
          offer_received?: boolean
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          application_id?: string
          outcome?: string
          ats_score_at_apply?: number | null
          interview_invited?: boolean
          offer_received?: boolean
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      applications: {
        Row: {
          id: string
          user_id: string
          job_title: string
          company: string
          job_url: string | null
          job_description: string | null
          generated_proposal: string | null
          status: string
          acceptance_score: number | null
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          job_title: string
          company?: string
          job_url?: string | null
          job_description?: string | null
          generated_proposal?: string | null
          status?: string
          acceptance_score?: number | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          job_title?: string
          company?: string
          job_url?: string | null
          job_description?: string | null
          generated_proposal?: string | null
          status?: string
          acceptance_score?: number | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      apply_queue: {
        Row: {
          id: string
          user_id: string
          job_title: string
          company: string
          platform: string
          budget: string | null
          job_url: string | null
          job_description: string
          match_score: number
          acceptance_probability: number
          match_reasoning: Json | null
          rejection_reason: string | null
          generated_proposal: string
          status: string
          user_notes: string | null
          skills_matched: string[] | null
          competition_level: string
          client_quality_score: number | null
          urgency: string
          batch_id: string | null
          scanned_at: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          job_title: string
          company?: string
          platform?: string
          budget?: string | null
          job_url?: string | null
          job_description?: string
          match_score?: number
          acceptance_probability?: number
          match_reasoning?: Json | null
          rejection_reason?: string | null
          generated_proposal?: string
          status?: string
          user_notes?: string | null
          skills_matched?: string[] | null
          competition_level?: string
          client_quality_score?: number | null
          urgency?: string
          batch_id?: string | null
          scanned_at?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          job_title?: string
          company?: string
          platform?: string
          budget?: string | null
          job_url?: string | null
          job_description?: string
          match_score?: number
          acceptance_probability?: number
          match_reasoning?: Json | null
          rejection_reason?: string | null
          generated_proposal?: string
          status?: string
          user_notes?: string | null
          skills_matched?: string[] | null
          competition_level?: string
          client_quality_score?: number | null
          urgency?: string
          batch_id?: string | null
          scanned_at?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      appsumo_codes: {
        Row: {
          id: string
          code: string
          tier_level: number
          is_redeemed: boolean
          redeemed_by_user_id: string | null
          redeemed_at: string | null
          created_at: string
          user_id: string | null
          tier: string | null
          redeemed_by: string | null
          expires_at: string | null
        }
        Insert: {
          id?: string
          code: string
          tier_level?: number
          is_redeemed?: boolean
          redeemed_by_user_id?: string | null
          redeemed_at?: string | null
          created_at?: string
          user_id?: string | null
          tier?: string | null
          redeemed_by?: string | null
          expires_at?: string | null
        }
        Update: {
          id?: string
          code?: string
          tier_level?: number
          is_redeemed?: boolean
          redeemed_by_user_id?: string | null
          redeemed_at?: string | null
          created_at?: string
          user_id?: string | null
          tier?: string | null
          redeemed_by?: string | null
          expires_at?: string | null
        }
        Relationships: []
      }
      appsumo_legacy_holders: {
        Row: {
          user_id: string
          tier: number
          codes_count: number
          evidence: string
          note: string | null
          recorded_at: string
        }
        Insert: {
          user_id: string
          tier: number
          codes_count?: number
          evidence?: string
          note?: string | null
          recorded_at?: string
        }
        Update: {
          user_id?: string
          tier?: number
          codes_count?: number
          evidence?: string
          note?: string | null
          recorded_at?: string
        }
        Relationships: []
      }
      b2b_credit_ledger: {
        Row: {
          id: string
          organization_id: string
          credits_balance: number
          credits_lifetime: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          credits_balance?: number
          credits_lifetime?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          credits_balance?: number
          credits_lifetime?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "b2b_credit_ledger_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      b2b_credit_packages: {
        Row: {
          id: string
          name: string
          credits: number
          price_usd: number
          bonus_credits: number
          is_active: boolean
          sort_order: number
          created_at: string
        }
        Insert: {
          id?: string
          name: string
          credits: number
          price_usd: number
          bonus_credits?: number
          is_active?: boolean
          sort_order?: number
          created_at?: string
        }
        Update: {
          id?: string
          name?: string
          credits?: number
          price_usd?: number
          bonus_credits?: number
          is_active?: boolean
          sort_order?: number
          created_at?: string
        }
        Relationships: []
      }
      b2b_credit_transactions: {
        Row: {
          id: string
          organization_id: string
          amount: number
          balance_after: number
          transaction_type: string
          reference_id: string | null
          description: string
          performed_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          amount: number
          balance_after: number
          transaction_type: string
          reference_id?: string | null
          description?: string
          performed_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          amount?: number
          balance_after?: number
          transaction_type?: string
          reference_id?: string | null
          description?: string
          performed_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "b2b_credit_transactions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      b2b_memory_bank: {
        Row: {
          id: string
          user_id: string | null
          category: string | null
          key_title: string
          memory_content: string
          created_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          category?: string | null
          key_title: string
          memory_content: string
          created_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          category?: string | null
          key_title?: string
          memory_content?: string
          created_at?: string | null
        }
        Relationships: []
      }
      batch_candidates: {
        Row: {
          id: string
          batch_id: string | null
          full_name: string
          title: string | null
          email: string | null
          location: string | null
          experience_years: number | null
          photo_url: string | null
          summary: string | null
          skills: string[] | null
          education: string | null
          work_history: Json | null
          raw_data: Json | null
          created_at: string | null
        }
        Insert: {
          id?: string
          batch_id?: string | null
          full_name?: string
          title?: string | null
          email?: string | null
          location?: string | null
          experience_years?: number | null
          photo_url?: string | null
          summary?: string | null
          skills?: string[] | null
          education?: string | null
          work_history?: Json | null
          raw_data?: Json | null
          created_at?: string | null
        }
        Update: {
          id?: string
          batch_id?: string | null
          full_name?: string
          title?: string | null
          email?: string | null
          location?: string | null
          experience_years?: number | null
          photo_url?: string | null
          summary?: string | null
          skills?: string[] | null
          education?: string | null
          work_history?: Json | null
          raw_data?: Json | null
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "batch_candidates_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "batch_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
      batch_evaluations: {
        Row: {
          id: string
          candidate_id: string | null
          batch_id: string | null
          overall_score: number | null
          rank_position: number
          why_this_candidate: string
          key_strengths: string[] | null
          missing_skills: string[] | null
          recommendation: string | null
          created_at: string | null
        }
        Insert: {
          id?: string
          candidate_id?: string | null
          batch_id?: string | null
          overall_score?: number | null
          rank_position?: number
          why_this_candidate?: string
          key_strengths?: string[] | null
          missing_skills?: string[] | null
          recommendation?: string | null
          created_at?: string | null
        }
        Update: {
          id?: string
          candidate_id?: string | null
          batch_id?: string | null
          overall_score?: number | null
          rank_position?: number
          why_this_candidate?: string
          key_strengths?: string[] | null
          missing_skills?: string[] | null
          recommendation?: string | null
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "batch_evaluations_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "batch_uploads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_evaluations_candidate_id_fkey"
            columns: ["candidate_id"]
            isOneToOne: false
            referencedRelation: "batch_candidates"
            referencedColumns: ["id"]
          },
        ]
      }
      batch_uploads: {
        Row: {
          id: string
          user_id: string | null
          file_name: string
          file_type: string
          total_candidates: number | null
          status: string | null
          job_context: string | null
          error_message: string | null
          created_at: string | null
          updated_at: string | null
          organization_id: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          file_name: string
          file_type: string
          total_candidates?: number | null
          status?: string | null
          job_context?: string | null
          error_message?: string | null
          created_at?: string | null
          updated_at?: string | null
          organization_id?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          file_name?: string
          file_type?: string
          total_candidates?: number | null
          status?: string | null
          job_context?: string | null
          error_message?: string | null
          created_at?: string | null
          updated_at?: string | null
          organization_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "batch_uploads_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_events: {
        Row: {
          id: string
          provider: string
          event_id: string
          event_type: string
          user_id: string | null
          email: string | null
          created_at: string
        }
        Insert: {
          id?: string
          provider: string
          event_id: string
          event_type: string
          user_id?: string | null
          email?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          provider?: string
          event_id?: string
          event_type?: string
          user_id?: string | null
          email?: string | null
          created_at?: string
        }
        Relationships: []
      }
      billing_fulfillment_keys: {
        Row: {
          id: string
          provider: string
          grant_key: string
          user_id: string | null
          plan: string | null
          created_at: string
        }
        Insert: {
          id?: string
          provider: string
          grant_key: string
          user_id?: string | null
          plan?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          provider?: string
          grant_key?: string
          user_id?: string | null
          plan?: string | null
          created_at?: string
        }
        Relationships: []
      }
      candidate_evaluations: {
        Row: {
          id: string
          job_posting_id: string
          organization_id: string
          candidate_name: string
          candidate_email: string | null
          cv_storage_path: string | null
          cv_text_extracted: string | null
          match_score_percentage: number | null
          confidence_score: number | null
          statistical_metrics: Json | null
          ai_analysis: Json | null
          processing_status: string
          error_message: string | null
          evaluated_by: string | null
          created_at: string
          updated_at: string
          embedding: string | null
          embedding_generated_at: string | null
        }
        Insert: {
          id?: string
          job_posting_id: string
          organization_id: string
          candidate_name?: string
          candidate_email?: string | null
          cv_storage_path?: string | null
          cv_text_extracted?: string | null
          match_score_percentage?: number | null
          confidence_score?: number | null
          statistical_metrics?: Json | null
          ai_analysis?: Json | null
          processing_status?: string
          error_message?: string | null
          evaluated_by?: string | null
          created_at?: string
          updated_at?: string
          embedding?: string | null
          embedding_generated_at?: string | null
        }
        Update: {
          id?: string
          job_posting_id?: string
          organization_id?: string
          candidate_name?: string
          candidate_email?: string | null
          cv_storage_path?: string | null
          cv_text_extracted?: string | null
          match_score_percentage?: number | null
          confidence_score?: number | null
          statistical_metrics?: Json | null
          ai_analysis?: Json | null
          processing_status?: string
          error_message?: string | null
          evaluated_by?: string | null
          created_at?: string
          updated_at?: string
          embedding?: string | null
          embedding_generated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "candidate_evaluations_job_posting_id_fkey"
            columns: ["job_posting_id"]
            isOneToOne: false
            referencedRelation: "job_postings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "candidate_evaluations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      client_decisions: {
        Row: {
          id: string
          share_id: string | null
          candidate_id: string | null
          status: string | null
          feedback: string | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          share_id?: string | null
          candidate_id?: string | null
          status?: string | null
          feedback?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          share_id?: string | null
          candidate_id?: string | null
          status?: string | null
          feedback?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_decisions_candidate_id_fkey"
            columns: ["candidate_id"]
            isOneToOne: false
            referencedRelation: "batch_candidates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_decisions_share_id_fkey"
            columns: ["share_id"]
            isOneToOne: false
            referencedRelation: "share_links"
            referencedColumns: ["id"]
          },
        ]
      }
      command_center_activities: {
        Row: {
          id: string
          user_id: string | null
          activity_type: string | null
          entity_id: string | null
          entity_name: string
          summary_snippet: string | null
          metadata: Json | null
          created_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          activity_type?: string | null
          entity_id?: string | null
          entity_name: string
          summary_snippet?: string | null
          metadata?: Json | null
          created_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          activity_type?: string | null
          entity_id?: string | null
          entity_name?: string
          summary_snippet?: string | null
          metadata?: Json | null
          created_at?: string | null
        }
        Relationships: []
      }
      compliance_audit_logs: {
        Row: {
          id: string
          organization_id: string | null
          user_id: string | null
          action: string
          resource_type: string | null
          resource_id: string | null
          legal_basis: string
          metadata: Json
          created_at: string
        }
        Insert: {
          id?: string
          organization_id?: string | null
          user_id?: string | null
          action: string
          resource_type?: string | null
          resource_id?: string | null
          legal_basis?: string
          metadata?: Json
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string | null
          user_id?: string | null
          action?: string
          resource_type?: string | null
          resource_id?: string | null
          legal_basis?: string
          metadata?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_packages: {
        Row: {
          id: string
          package_key: string
          name: string
          credits: number
          price_usd: number
          checkout_url: string | null
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          package_key: string
          name: string
          credits: number
          price_usd: number
          checkout_url?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          package_key?: string
          name?: string
          credits?: number
          price_usd?: number
          checkout_url?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      credit_transactions: {
        Row: {
          id: string
          user_id: string
          amount: number
          balance_after: number
          transaction_type: string
          reference_type: string | null
          reference_id: string | null
          description: string | null
          created_at: string
          unit: string
          idempotency_key: string | null
          metadata: Json
        }
        Insert: {
          id?: string
          user_id: string
          amount: number
          balance_after: number
          transaction_type: string
          reference_type?: string | null
          reference_id?: string | null
          description?: string | null
          created_at?: string
          unit?: string
          idempotency_key?: string | null
          metadata?: Json
        }
        Update: {
          id?: string
          user_id?: string
          amount?: number
          balance_after?: number
          transaction_type?: string
          reference_type?: string | null
          reference_id?: string | null
          description?: string | null
          created_at?: string
          unit?: string
          idempotency_key?: string | null
          metadata?: Json
        }
        Relationships: []
      }
      crm_applications: {
        Row: {
          id: string
          user_id: string
          company_name: string
          job_title: string
          status: string
          match_score: number
          job_description: string | null
          generated_pitch: string | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          company_name: string
          job_title: string
          status?: string
          match_score?: number
          job_description?: string | null
          generated_pitch?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          company_name?: string
          job_title?: string
          status?: string
          match_score?: number
          job_description?: string | null
          generated_pitch?: string | null
          created_at?: string
        }
        Relationships: []
      }
      job_analysis_cache: {
        Row: {
          id: string
          content_hash: string
          job_url: string | null
          raw_snippet: string
          stage1_result: Json
          model_used: string
          tokens_used: number | null
          hit_count: number
          created_at: string
          expires_at: string
        }
        Insert: {
          id?: string
          content_hash: string
          job_url?: string | null
          raw_snippet: string
          stage1_result: Json
          model_used?: string
          tokens_used?: number | null
          hit_count?: number
          created_at?: string
          expires_at?: string
        }
        Update: {
          id?: string
          content_hash?: string
          job_url?: string | null
          raw_snippet?: string
          stage1_result?: Json
          model_used?: string
          tokens_used?: number | null
          hit_count?: number
          created_at?: string
          expires_at?: string
        }
        Relationships: []
      }
      job_postings: {
        Row: {
          id: string
          organization_id: string
          title: string
          description: string
          required_skills: Json
          nice_to_have_skills: Json
          seniority_level: string
          employment_type: string
          location: string | null
          salary_range: Json | null
          created_by: string
          is_active: boolean
          candidate_count: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          title: string
          description: string
          required_skills?: Json
          nice_to_have_skills?: Json
          seniority_level?: string
          employment_type?: string
          location?: string | null
          salary_range?: Json | null
          created_by: string
          is_active?: boolean
          candidate_count?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          title?: string
          description?: string
          required_skills?: Json
          nice_to_have_skills?: Json
          seniority_level?: string
          employment_type?: string
          location?: string | null
          salary_range?: Json | null
          created_by?: string
          is_active?: boolean
          candidate_count?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_postings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      job_proposals: {
        Row: {
          id: string
          batch_id: string | null
          user_id: string | null
          job_title: string
          client_name: string | null
          compatibility_score: number | null
          rank_position: number | null
          why_apply_rationale: string
          generated_proposal: string | null
          auto_fill_payload: string | null
          raw_data: Json | null
          created_at: string | null
        }
        Insert: {
          id?: string
          batch_id?: string | null
          user_id?: string | null
          job_title: string
          client_name?: string | null
          compatibility_score?: number | null
          rank_position?: number | null
          why_apply_rationale?: string
          generated_proposal?: string | null
          auto_fill_payload?: string | null
          raw_data?: Json | null
          created_at?: string | null
        }
        Update: {
          id?: string
          batch_id?: string | null
          user_id?: string | null
          job_title?: string
          client_name?: string | null
          compatibility_score?: number | null
          rank_position?: number | null
          why_apply_rationale?: string
          generated_proposal?: string | null
          auto_fill_payload?: string | null
          raw_data?: Json | null
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_proposals_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "batch_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          id: string
          email: string
          source: string
          tag: string
          gdpr_consent: boolean
          created_at: string
          synced_at: string | null
          sync_failed: boolean | null
          sync_error: string | null
        }
        Insert: {
          id?: string
          email: string
          source?: string
          tag?: string
          gdpr_consent?: boolean
          created_at?: string
          synced_at?: string | null
          sync_failed?: boolean | null
          sync_error?: string | null
        }
        Update: {
          id?: string
          email?: string
          source?: string
          tag?: string
          gdpr_consent?: boolean
          created_at?: string
          synced_at?: string | null
          sync_failed?: boolean | null
          sync_error?: string | null
        }
        Relationships: []
      }
      lemonsqueezy_subscriptions: {
        Row: {
          id: string
          user_id: string | null
          ls_subscription_id: string
          ls_customer_id: string | null
          ls_order_id: string | null
          variant_id: string | null
          product_id: string | null
          status: string
          plan_tier: string | null
          billing_period: string | null
          renews_at: string | null
          ends_at: string | null
          cancelled_at: string | null
          payload: Json | null
          created_at: string | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          ls_subscription_id: string
          ls_customer_id?: string | null
          ls_order_id?: string | null
          variant_id?: string | null
          product_id?: string | null
          status?: string
          plan_tier?: string | null
          billing_period?: string | null
          renews_at?: string | null
          ends_at?: string | null
          cancelled_at?: string | null
          payload?: Json | null
          created_at?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          ls_subscription_id?: string
          ls_customer_id?: string | null
          ls_order_id?: string | null
          variant_id?: string | null
          product_id?: string | null
          status?: string
          plan_tier?: string | null
          billing_period?: string | null
          renews_at?: string | null
          ends_at?: string | null
          cancelled_at?: string | null
          payload?: Json | null
          created_at?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      license_keys: {
        Row: {
          id: string
          code: string
          tier: string
          status: string
          redeemed_by: string | null
          redeemed_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          code: string
          tier?: string
          status?: string
          redeemed_by?: string | null
          redeemed_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          code?: string
          tier?: string
          status?: string
          redeemed_by?: string | null
          redeemed_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "license_keys_redeemed_by_fkey"
            columns: ["redeemed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      organization_invites: {
        Row: {
          id: string
          organization_id: string | null
          email: string
          role: string
          invited_by: string | null
          status: string
          created_at: string
          expires_at: string
          email_status: string | null
          email_sent_at: string | null
        }
        Insert: {
          id?: string
          organization_id?: string | null
          email: string
          role?: string
          invited_by?: string | null
          status?: string
          created_at?: string
          expires_at?: string
          email_status?: string | null
          email_sent_at?: string | null
        }
        Update: {
          id?: string
          organization_id?: string | null
          email?: string
          role?: string
          invited_by?: string | null
          status?: string
          created_at?: string
          expires_at?: string
          email_status?: string | null
          email_sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organization_invites_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          id: string
          organization_id: string
          user_id: string
          role: string
          invited_at: string
          joined_at: string | null
          invited_by: string | null
          invited_email: string | null
          org_id: string | null
          granted_b2b_access: boolean
        }
        Insert: {
          id?: string
          organization_id: string
          user_id: string
          role?: string
          invited_at?: string
          joined_at?: string | null
          invited_by?: string | null
          invited_email?: string | null
          org_id?: string | null
          granted_b2b_access?: boolean
        }
        Update: {
          id?: string
          organization_id?: string
          user_id?: string
          role?: string
          invited_at?: string
          joined_at?: string | null
          invited_by?: string | null
          invited_email?: string | null
          org_id?: string | null
          granted_b2b_access?: boolean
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
          id: string
          name: string
          license_key: string
          owner_email: string
          max_seats: number
          used_seats: number
          plan_type: string
          is_active: boolean
          expires_at: string | null
          notes: string | null
          created_at: string
          updated_at: string
          logo_url: string | null
          default_cv_template: string
          branding_accent_color: string | null
          subscription_tier: string
          cv_evaluations_used: number
          cv_evaluations_limit: number
        }
        Insert: {
          id?: string
          name: string
          license_key: string
          owner_email: string
          max_seats?: number
          used_seats?: number
          plan_type?: string
          is_active?: boolean
          expires_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          logo_url?: string | null
          default_cv_template?: string
          branding_accent_color?: string | null
          subscription_tier?: string
          cv_evaluations_used?: number
          cv_evaluations_limit?: number
        }
        Update: {
          id?: string
          name?: string
          license_key?: string
          owner_email?: string
          max_seats?: number
          used_seats?: number
          plan_type?: string
          is_active?: boolean
          expires_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          logo_url?: string | null
          default_cv_template?: string
          branding_accent_color?: string | null
          subscription_tier?: string
          cv_evaluations_used?: number
          cv_evaluations_limit?: number
        }
        Relationships: []
      }
      outcome_tracking: {
        Row: {
          id: string
          user_id: string
          application_id: string | null
          queue_item_id: string | null
          was_viewed: boolean | null
          client_replied: boolean | null
          outcome: string | null
          proposal_style_tags: string[] | null
          job_platform: string | null
          job_category: string | null
          match_score_at_apply: number | null
          lessons_learned: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          application_id?: string | null
          queue_item_id?: string | null
          was_viewed?: boolean | null
          client_replied?: boolean | null
          outcome?: string | null
          proposal_style_tags?: string[] | null
          job_platform?: string | null
          job_category?: string | null
          match_score_at_apply?: number | null
          lessons_learned?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          application_id?: string | null
          queue_item_id?: string | null
          was_viewed?: boolean | null
          client_replied?: boolean | null
          outcome?: string | null
          proposal_style_tags?: string[] | null
          job_platform?: string | null
          job_category?: string | null
          match_score_at_apply?: number | null
          lessons_learned?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "outcome_tracking_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outcome_tracking_queue_item_id_fkey"
            columns: ["queue_item_id"]
            isOneToOne: false
            referencedRelation: "apply_queue"
            referencedColumns: ["id"]
          },
        ]
      }
      pending_pass_grants: {
        Row: {
          id: string
          email: string
          event_id: string
          provider: string
          credits: number
          claimed_at: string | null
          claimed_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          email: string
          event_id: string
          provider: string
          credits?: number
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          email?: string
          event_id?: string
          provider?: string
          credits?: number
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
        }
        Relationships: []
      }
      pending_upgrades: {
        Row: {
          id: string
          email: string
          plan: string
          sale_id: string | null
          processed: boolean | null
          created_at: string
          processed_at: string | null
          payment_data: Json | null
        }
        Insert: {
          id?: string
          email: string
          plan: string
          sale_id?: string | null
          processed?: boolean | null
          created_at?: string
          processed_at?: string | null
          payment_data?: Json | null
        }
        Update: {
          id?: string
          email?: string
          plan?: string
          sale_id?: string | null
          processed?: boolean | null
          created_at?: string
          processed_at?: string | null
          payment_data?: Json | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          id: string
          user_id: string
          full_name: string | null
          skills: string[] | null
          experience: string | null
          hourly_rate: number | null
          bio: string | null
          subscription_plan: string
          daily_proposals_used: number
          last_usage_reset: string
          created_at: string
          updated_at: string
          trial_started_at: string | null
          trial_claimed: boolean | null
          onboarding_role: string | null
          onboarding_experience: string | null
          onboarding_goal: string | null
          onboarding_volume: string | null
          onboarding_completed: boolean | null
          career_roadmap: Json | null
          bonus_credits: number
          referral_code: string | null
          user_segment: string | null
          platform_type: string | null
          profession_cluster: string | null
          subscription_expires_at: string | null
          billing_period: string | null
          portfolio_projects: Json | null
          credits_balance: number
          free_credits_granted: boolean
          plan_type: string
          referred_by: string | null
          org_id: string | null
          org_role: string
          monthly_credit_limit: number
          remaining_credits: number
          credit_reset_date: string | null
          subscription_tier: string
          b2b_features_enabled: boolean
          byok_unlocked: boolean
          custom_openai_key: string | null
          appsumo_codes_count: number
          subscription_status: string
          subscription_paused_at: string | null
          subscription_pause_until: string | null
          subscription_pause_reason: string | null
          ls_customer_id: string | null
          ls_subscription_id: string | null
          appsumo_tier: number
          credits_remaining: number | null
          credits_reset_at: string | null
          encrypted_openai_key: string | null
          is_account_paused: boolean
          trial_ends_at: string | null
          is_trial_active: boolean
          has_used_trial: boolean
          b2b_subscription_status: string
          appsumo_plan: string
          profession: string | null
          platform_preference: string | null
          experience_level: string | null
          tech_stack: string | null
          hourly_rate_target: string | null
          availability: string | null
          proposal_tone: string | null
          main_pain_point: string | null
          work_mode: string | null
          primary_goal: string | null
          free_proposals_left: number
          free_cvs_left: number
          tier: string | null
          b2b_access: boolean
          apply_queue_access: boolean
          plan_tier: string | null
          credits_limit: number | null
          is_appsumo: boolean
          referral_reward_at: string | null
          single_pass_credits: number
          polar_customer_id: string | null
          polar_subscription_id: string | null
          auth_provider: string | null
          paddle_customer_id: string | null
          paddle_subscription_id: string | null
          paddle_transaction_id: string | null
          past_due_since: string | null
          legacy_lifetime_tier: number
          paddle_subscription_status: string | null
          paddle_subscription_version: string | null
          app_paused: boolean
          paddle_price_id: string | null
          paddle_product_id: string | null
          paddle_scheduled_change_action: string | null
          paddle_scheduled_change_at: string | null
          avatar_url: string | null // live-only (no migration)
          has_byok_key: boolean
          free_premium_downloads_used: number
        }
        Insert: {
          id?: string
          user_id: string
          full_name?: string | null
          skills?: string[] | null
          experience?: string | null
          hourly_rate?: number | null
          bio?: string | null
          subscription_plan?: string
          daily_proposals_used?: number
          last_usage_reset?: string
          created_at?: string
          updated_at?: string
          trial_started_at?: string | null
          trial_claimed?: boolean | null
          onboarding_role?: string | null
          onboarding_experience?: string | null
          onboarding_goal?: string | null
          onboarding_volume?: string | null
          onboarding_completed?: boolean | null
          career_roadmap?: Json | null
          bonus_credits?: number
          referral_code?: string | null
          user_segment?: string | null
          platform_type?: string | null
          profession_cluster?: string | null
          subscription_expires_at?: string | null
          billing_period?: string | null
          portfolio_projects?: Json | null
          credits_balance?: number
          free_credits_granted?: boolean
          plan_type?: string
          referred_by?: string | null
          org_id?: string | null
          org_role?: string
          monthly_credit_limit?: number
          remaining_credits?: number
          credit_reset_date?: string | null
          subscription_tier?: string
          b2b_features_enabled?: boolean
          byok_unlocked?: boolean
          custom_openai_key?: string | null
          appsumo_codes_count?: number
          subscription_status?: string
          subscription_paused_at?: string | null
          subscription_pause_until?: string | null
          subscription_pause_reason?: string | null
          ls_customer_id?: string | null
          ls_subscription_id?: string | null
          appsumo_tier?: number
          credits_remaining?: number | null
          credits_reset_at?: string | null
          encrypted_openai_key?: string | null
          is_account_paused?: boolean
          trial_ends_at?: string | null
          is_trial_active?: boolean
          has_used_trial?: boolean
          b2b_subscription_status?: string
          appsumo_plan?: string
          profession?: string | null
          platform_preference?: string | null
          experience_level?: string | null
          tech_stack?: string | null
          hourly_rate_target?: string | null
          availability?: string | null
          proposal_tone?: string | null
          main_pain_point?: string | null
          work_mode?: string | null
          primary_goal?: string | null
          free_proposals_left?: number
          free_cvs_left?: number
          tier?: string | null
          b2b_access?: boolean
          apply_queue_access?: boolean
          plan_tier?: string | null
          credits_limit?: number | null
          is_appsumo?: boolean
          referral_reward_at?: string | null
          single_pass_credits?: number
          polar_customer_id?: string | null
          polar_subscription_id?: string | null
          auth_provider?: string | null
          paddle_customer_id?: string | null
          paddle_subscription_id?: string | null
          paddle_transaction_id?: string | null
          past_due_since?: string | null
          legacy_lifetime_tier?: number
          paddle_subscription_status?: string | null
          paddle_subscription_version?: string | null
          app_paused?: boolean
          paddle_price_id?: string | null
          paddle_product_id?: string | null
          paddle_scheduled_change_action?: string | null
          paddle_scheduled_change_at?: string | null
          avatar_url?: string | null // live-only (no migration)
          has_byok_key?: boolean
          free_premium_downloads_used?: number
        }
        Update: {
          id?: string
          user_id?: string
          full_name?: string | null
          skills?: string[] | null
          experience?: string | null
          hourly_rate?: number | null
          bio?: string | null
          subscription_plan?: string
          daily_proposals_used?: number
          last_usage_reset?: string
          created_at?: string
          updated_at?: string
          trial_started_at?: string | null
          trial_claimed?: boolean | null
          onboarding_role?: string | null
          onboarding_experience?: string | null
          onboarding_goal?: string | null
          onboarding_volume?: string | null
          onboarding_completed?: boolean | null
          career_roadmap?: Json | null
          bonus_credits?: number
          referral_code?: string | null
          user_segment?: string | null
          platform_type?: string | null
          profession_cluster?: string | null
          subscription_expires_at?: string | null
          billing_period?: string | null
          portfolio_projects?: Json | null
          credits_balance?: number
          free_credits_granted?: boolean
          plan_type?: string
          referred_by?: string | null
          org_id?: string | null
          org_role?: string
          monthly_credit_limit?: number
          remaining_credits?: number
          credit_reset_date?: string | null
          subscription_tier?: string
          b2b_features_enabled?: boolean
          byok_unlocked?: boolean
          custom_openai_key?: string | null
          appsumo_codes_count?: number
          subscription_status?: string
          subscription_paused_at?: string | null
          subscription_pause_until?: string | null
          subscription_pause_reason?: string | null
          ls_customer_id?: string | null
          ls_subscription_id?: string | null
          appsumo_tier?: number
          credits_remaining?: number | null
          credits_reset_at?: string | null
          encrypted_openai_key?: string | null
          is_account_paused?: boolean
          trial_ends_at?: string | null
          is_trial_active?: boolean
          has_used_trial?: boolean
          b2b_subscription_status?: string
          appsumo_plan?: string
          profession?: string | null
          platform_preference?: string | null
          experience_level?: string | null
          tech_stack?: string | null
          hourly_rate_target?: string | null
          availability?: string | null
          proposal_tone?: string | null
          main_pain_point?: string | null
          work_mode?: string | null
          primary_goal?: string | null
          free_proposals_left?: number
          free_cvs_left?: number
          tier?: string | null
          b2b_access?: boolean
          apply_queue_access?: boolean
          plan_tier?: string | null
          credits_limit?: number | null
          is_appsumo?: boolean
          referral_reward_at?: string | null
          single_pass_credits?: number
          polar_customer_id?: string | null
          polar_subscription_id?: string | null
          auth_provider?: string | null
          paddle_customer_id?: string | null
          paddle_subscription_id?: string | null
          paddle_transaction_id?: string | null
          past_due_since?: string | null
          legacy_lifetime_tier?: number
          paddle_subscription_status?: string | null
          paddle_subscription_version?: string | null
          app_paused?: boolean
          paddle_price_id?: string | null
          paddle_product_id?: string | null
          paddle_scheduled_change_action?: string | null
          paddle_scheduled_change_at?: string | null
          avatar_url?: string | null // live-only (no migration)
          has_byok_key?: boolean
          free_premium_downloads_used?: number
        }
        Relationships: [
          {
            foreignKeyName: "profiles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      proposals: {
        Row: {
          id: string
          user_id: string
          job_description: string
          generated_proposal: string
          status: string
          created_at: string
          share_token: string | null
        }
        Insert: {
          id?: string
          user_id: string
          job_description: string
          generated_proposal: string
          status?: string
          created_at?: string
          share_token?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          job_description?: string
          generated_proposal?: string
          status?: string
          created_at?: string
          share_token?: string | null
        }
        Relationships: []
      }
      referrals: {
        Row: {
          id: string
          referrer_user_id: string
          referred_user_id: string
          created_at: string
          credits_awarded: number
          referred_subscribed: boolean
          referred_subscribed_at: string | null
        }
        Insert: {
          id?: string
          referrer_user_id: string
          referred_user_id: string
          created_at?: string
          credits_awarded?: number
          referred_subscribed?: boolean
          referred_subscribed_at?: string | null
        }
        Update: {
          id?: string
          referrer_user_id?: string
          referred_user_id?: string
          created_at?: string
          credits_awarded?: number
          referred_subscribed?: boolean
          referred_subscribed_at?: string | null
        }
        Relationships: []
      }
      reviews: {
        Row: {
          id: string
          user_id: string | null
          name: string
          role: string | null
          company: string | null
          rating: number
          content: string
          avatar_url: string | null
          is_approved: boolean | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          role?: string | null
          company?: string | null
          rating: number
          content: string
          avatar_url?: string | null
          is_approved?: boolean | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          role?: string | null
          company?: string | null
          rating?: number
          content?: string
          avatar_url?: string | null
          is_approved?: boolean | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      share_links: {
        Row: {
          id: string
          batch_id: string | null
          user_id: string | null
          share_code: string
          passcode: string | null
          title: string | null
          is_active: boolean | null
          created_at: string | null
        }
        Insert: {
          id?: string
          batch_id?: string | null
          user_id?: string | null
          share_code: string
          passcode?: string | null
          title?: string | null
          is_active?: boolean | null
          created_at?: string | null
        }
        Update: {
          id?: string
          batch_id?: string | null
          user_id?: string | null
          share_code?: string
          passcode?: string | null
          title?: string | null
          is_active?: boolean | null
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "share_links_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "batch_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
      sovereign_memory: {
        Row: {
          id: string
          user_id: string | null
          company_name: string | null
          industry: string | null
          tech_stack: string[] | null
          cultural_values: string[] | null
          ideal_candidate_persona: string | null
          winning_proposal_patterns: string[] | null
          brand_voice: string | null
          calendly_url: string | null
          webhook_url: string | null
          created_at: string | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          company_name?: string | null
          industry?: string | null
          tech_stack?: string[] | null
          cultural_values?: string[] | null
          ideal_candidate_persona?: string | null
          winning_proposal_patterns?: string[] | null
          brand_voice?: string | null
          calendly_url?: string | null
          webhook_url?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          company_name?: string | null
          industry?: string | null
          tech_stack?: string[] | null
          cultural_values?: string[] | null
          ideal_candidate_persona?: string | null
          winning_proposal_patterns?: string[] | null
          brand_voice?: string | null
          calendly_url?: string | null
          webhook_url?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          id: string
          user_id: string | null
          lemon_squeezy_id: string
          order_id: string
          store_id: string
          customer_id: string
          variant_id: string
          product_name: string
          status: string
          renews_at: string | null
          ends_at: string | null
          created_at: string | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          lemon_squeezy_id: string
          order_id: string
          store_id: string
          customer_id: string
          variant_id: string
          product_name: string
          status: string
          renews_at?: string | null
          ends_at?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          lemon_squeezy_id?: string
          order_id?: string
          store_id?: string
          customer_id?: string
          variant_id?: string
          product_name?: string
          status?: string
          renews_at?: string | null
          ends_at?: string | null
          created_at?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      talent_pool_profiles: {
        Row: {
          id: string
          org_id: string | null
          user_id: string | null
          candidate_name: string
          email: string | null
          cv_text: string | null
          skills: string[]
          location: string | null
          embedding_text: string | null
          trust_score: number | null
          created_at: string
        }
        Insert: {
          id?: string
          org_id?: string | null
          user_id?: string | null
          candidate_name: string
          email?: string | null
          cv_text?: string | null
          skills?: string[]
          location?: string | null
          embedding_text?: string | null
          trust_score?: number | null
          created_at?: string
        }
        Update: {
          id?: string
          org_id?: string | null
          user_id?: string | null
          candidate_name?: string
          email?: string | null
          cv_text?: string | null
          skills?: string[]
          location?: string | null
          embedding_text?: string | null
          trust_score?: number | null
          created_at?: string
        }
        Relationships: []
      }
      trial_claims: {
        Row: {
          id: string
          user_id: string
          claimed_at: string
          expires_at: string
        }
        Insert: {
          id?: string
          user_id: string
          claimed_at?: string
          expires_at: string
        }
        Update: {
          id?: string
          user_id?: string
          claimed_at?: string
          expires_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          user_id: string
          role: Database["public"]["Enums"]["app_role"]
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          role: Database["public"]["Enums"]["app_role"]
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          role?: Database["public"]["Enums"]["app_role"]
          created_at?: string
        }
        Relationships: []
      }
      workflow_events: {
        Row: {
          id: string
          user_id: string | null
          share_id: string | null
          candidate_id: string | null
          event_type: string
          payload: Json | null
          created_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          share_id?: string | null
          candidate_id?: string | null
          event_type: string
          payload?: Json | null
          created_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          share_id?: string | null
          candidate_id?: string | null
          event_type?: string
          payload?: Json | null
          created_at?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      appsumo_stacking_summary: {
        Row: {
          user_id: string | null
          codes_redeemed: number | null
          last_redeemed_at: string | null
          tier_label: string | null
        }
        Relationships: []
      }
      profiles_safe: {
        Row: {
          [key: string]: unknown
          id: string
          user_id: string
          has_byok_key: boolean | null
        }
        Relationships: []
      }
    }
    Functions: {
      accept_org_invite:
        {
          Args: {
            _invite_id: string
          }
          Returns: string
        }
      add_b2b_credits:
        {
          Args: {
            _amount: number
            _description?: string
            _org_id: string
            _reference?: string
            _type?: string
          }
          Returns: number
        }
      ai_action_refund_stale:
        {
          Args: {
            older_than_minutes?: number
          }
          Returns: number
        }
      ai_action_reserve:
        {
          Args: {
            amount_input: number
            kind_input: string
            request_id_input: string
            user_id_input: string
          }
          Returns: Json
        }
      ai_action_settle:
        {
          Args: {
            outcome_input: string
            request_id_input: string
            user_id_input: string
          }
          Returns: Json
        }
      apply_credit_change:
        {
          Args: {
            _amount: number
            _description?: string
            _reference_id?: string
            _reference_type?: string
            _transaction_type: string
            _user_id: string
          }
          Returns: number
        }
      apply_subscription_entitlements:
        {
          Args: {
            customer_id_input?: string
            grant_key_input?: string
            period_input: string
            plan_input: string
            status_input: string
            subscription_id_input?: string
            user_id_input: string
            version_input?: string
          }
          Returns: Json
        }
      appsumo_monthly_quota:
        {
          Args: {
            p_plan: string
            p_tier: number
          }
          Returns: number
        }
      b2b_caller_entitled:
        {
          Args: Record<PropertyKey, never>
          Returns: boolean
        }
      b2b_caller_in_org:
        {
          Args: {
            _org_id: string
          }
          Returns: boolean
        }
      billing_canonical_monthly_credits:
        {
          Args: {
            credits_balance_input: number
            credits_remaining_input: number
            remaining_input: number
          }
          Returns: number
        }
      billing_is_paid_saas_plan:
        {
          Args: {
            plan_input: string
          }
          Returns: boolean
        }
      billing_lock_profile:
        {
          Args: {
            user_id_input: string
          }
          Returns: unknown
        }
      billing_past_due_grace:
        {
          Args: Record<PropertyKey, never>
          Returns: string
        }
      billing_plan_credit_limit:
        {
          Args: {
            plan_input: string
          }
          Returns: number
        }
      billing_request_is_end_user:
        {
          Args: Record<PropertyKey, never>
          Returns: boolean
        }
      billing_subscription_effective_lapsed:
        {
          Args: {
            now_input?: string
            past_due_since_input: string
            status_input: string
          }
          Returns: boolean
        }
      billing_subscription_is_lapsed:
        {
          Args: {
            status_input: string
          }
          Returns: boolean
        }
      caller_org_id:
        {
          Args: Record<PropertyKey, never>
          Returns: string
        }
      can_claim_trial:
        {
          Args: {
            _user_id: string
          }
          Returns: boolean
        }
      claim_pending_billing:
        {
          Args: {
            email_input?: string
            user_id_input: string
          }
          Returns: number
        }
      claim_pending_pass_grants:
        {
          Args: {
            email_input?: string
            user_id_input: string
          }
          Returns: number
        }
      consume_b2b_credit:
        {
          Args: {
            _amount?: number
            _description?: string
            _org_id: string
            _reference_id?: string
          }
          Returns: boolean
        }
      consume_credit:
        {
          Args: {
            _amount?: number
            _reason?: string
            _user_id: string
          }
          Returns: boolean
        }
      consume_free_allowance:
        {
          Args: {
            p_kind: string
          }
          Returns: number
        }
      consume_free_allowance_for_user:
        {
          Args: {
            p_kind: string
            p_user_id: string
          }
          Returns: number
        }
      create_organization:
        {
          Args: {
            _name: string
          }
          Returns: Json
        }
      credit_admin_adjust:
        {
          Args: {
            _actor_user_id: string
            _delta: number
            _reason: string
            _target_user_id: string
          }
          Returns: Json
        }
      credit_ledger_reconciliation:
        {
          Args: {
            _limit?: number
          }
          Returns: { user_id: string; balance: number; ledger_sum: number; difference: number; ledger_rows: number }[]
        }
      credit_ledger_write:
        {
          Args: {
            _amount: number
            _balance_after: number
            _description: string
            _idem: string
            _metadata: Json
            _ref_id: string
            _ref_type: string
            _type: string
            _unit: string
            _user_id: string
          }
          Returns: undefined
        }
      deduct_monthly_credit:
        {
          Args: {
            amount_input?: number
            user_id_input: string
          }
          Returns: boolean
        }
      expire_stale_b2b_trials:
        {
          Args: Record<PropertyKey, never>
          Returns: undefined
        }
      generate_appsumo_codes:
        {
          Args: {
            p_count: number
            p_tier_level: number
          }
          Returns: { code: string; tier_level: number }[]
        }
      get_candidates_ranked:
        {
          Args: {
            _caller_user_id: string
            _job_posting_id: string
          }
          Returns: { id: string; candidate_name: string; candidate_email: string; match_score_percentage: number; confidence_score: number; statistical_metrics: Json; ai_analysis: Json; processing_status: string; created_at: string; percentile_rank: number }[]
        }
      get_my_org_invites:
        {
          Args: Record<PropertyKey, never>
          Returns: { id: string; organization_name: string; role: string; created_at: string }[]
        }
      get_my_organization:
        {
          Args: Record<PropertyKey, never>
          Returns: Json
        }
      get_org_members:
        {
          Args: {
            _admin_user_id: string
          }
          Returns: { user_id: string; full_name: string; email: string; org_role: string; credits_balance: number; subscription_plan: string; optimizations: number; interviews: number; latest_score: number; joined_at: string }[]
        }
      get_org_team:
        {
          Args: Record<PropertyKey, never>
          Returns: { user_id: string; email: string; full_name: string; member_role: string; is_self: boolean; joined_at: string }[]
        }
      get_share_decisions:
        {
          Args: {
            p_code: string
            p_passcode?: string
          }
          Returns: Json
        }
      get_share_portal:
        {
          Args: {
            p_code: string
            p_passcode?: string
          }
          Returns: Json
        }
      get_shared_proposal:
        {
          Args: {
            p_token: string
          }
          Returns: { generated_proposal: string; created_at: string }[]
        }
      get_trial_claims_count:
        {
          Args: Record<PropertyKey, never>
          Returns: number
        }
      grant_org_admin:
        {
          Args: {
            _org_id: string
            _user_id: string
          }
          Returns: undefined
        }
      grant_single_pass:
        {
          Args: {
            email_input?: string
            event_id_input: string
            provider_input: string
            user_id_input: string
          }
          Returns: number
        }
      has_role:
        {
          Args: {
            _role: Database["public"]["Enums"]["app_role"]
            _user_id: string
          }
          Returns: boolean
        }
      invite_org_member:
        {
          Args: {
            _email: string
            _role?: string
          }
          Returns: Json
        }
      is_appsumo_lifetime_profile:
        {
          Args: {
            p_row: unknown
          }
          Returns: boolean
        }
      leave_organization:
        {
          Args: Record<PropertyKey, never>
          Returns: string
        }
      list_org_invites:
        {
          Args: Record<PropertyKey, never>
          Returns: { id: string; email: string; role: string; status: string; created_at: string }[]
        }
      org_grant_b2b_access:
        {
          Args: {
            _org_id: string
            _user_id: string
          }
          Returns: undefined
        }
      org_release_b2b_access:
        {
          Args: {
            _org_id: string
            _user_id: string
          }
          Returns: undefined
        }
      purge_expired_job_cache:
        {
          Args: Record<PropertyKey, never>
          Returns: undefined
        }
      record_paddle_subscription_details:
        {
          Args: {
            price_id_input?: string
            product_id_input?: string
            scheduled_action_input?: string
            scheduled_at_input?: string
            subscription_id_input: string
            user_id_input: string
            version_input?: string
          }
          Returns: Json
        }
      redeem_appsumo_code:
        {
          Args: {
            code_input: string
          }
          Returns: Json
        }
        | {
          Args: {
            code_input: string
            user_id_input: string
          }
          Returns: string
        }
      redeem_org_license:
        {
          Args: {
            _key: string
            _user_id: string
          }
          Returns: string
        }
      redeem_stacking_code:
        {
          Args: {
            input_code: string
            target_user_id: string
          }
          Returns: string
        }
      refresh_appsumo_monthly_credits:
        {
          Args: Record<PropertyKey, never>
          Returns: number
        }
      remove_org_member:
        {
          Args: {
            _admin_user_id: string
            _member_user_id: string
          }
          Returns: boolean
        }
      reset_monthly_credits_if_due:
        {
          Args: {
            user_id_input: string
          }
          Returns: number
        }
      restore_paddle_purchase:
        {
          Args: {
            grant_key_input: string
          }
          Returns: boolean
        }
      revoke_org_invite:
        {
          Args: {
            _invite_id: string
          }
          Returns: boolean
        }
      revoke_paddle_purchase:
        {
          Args: {
            agency_input?: boolean
            current_period_input?: boolean
            grant_key_input?: string
            kind_input: string
            subscription_id_input?: string
            transaction_id_input: string
            user_id_input?: string
          }
          Returns: Json
        }
      search_talent_pool:
        {
          Args: {
            _match_count?: number
            _match_threshold?: number
            _min_score?: number
            _org_id: string
            _query_embedding: number[]
            _verdict_filter?: string[]
          }
          Returns: { id: string; candidate_name: string; candidate_email: string; job_posting_id: string; match_score_percentage: number; confidence_score: number; statistical_metrics: Json; ai_analysis: Json; processing_status: string; created_at: string; similarity: number }[]
        }
      set_org_branding:
        {
          Args: {
            _logo_url: string
          }
          Returns: string
        }
      set_org_member_role:
        {
          Args: {
            _member_user_id: string
            _role: string
          }
          Returns: string
        }
      set_subscription_state:
        {
          Args: {
            agency_input?: boolean
            status_input: string
            subscription_id_input?: string
            user_id_input: string
            version_input?: string
          }
          Returns: Json
        }
      share_portal_resolve:
        {
          Args: {
            p_code: string
            p_passcode: string
          }
          Returns: { share_id: string; batch_id: string; title: string; owner_user_id: string; passcode_required: boolean; passcode_ok: boolean }[]
        }
      start_b2b_cardless_trial:
        {
          Args: Record<PropertyKey, never>
          Returns: Json
        }
      submit_client_decision:
        {
          Args: {
            p_candidate_id: string
            p_code: string
            p_feedback?: string
            p_passcode: string
            p_status: string
          }
          Returns: boolean
        }
      sweep_expired_org_access:
        {
          Args: Record<PropertyKey, never>
          Returns: number
        }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user"
      appsumo_plan_enum: "none" | "tier_1" | "tier_2" | "tier_3"
      b2b_subscription_status: "none" | "trialing" | "active" | "past_due" | "canceled"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      app_role: ["admin", "moderator", "user"],
      appsumo_plan_enum: ["none", "tier_1", "tier_2", "tier_3"],
      b2b_subscription_status: ["none", "trialing", "active", "past_due", "canceled"],
    },
  },
} as const
