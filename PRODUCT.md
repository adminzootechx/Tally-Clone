# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

TypeScript monorepo: NestJS API + PostgreSQL + React (Vite) web app. Cloud-hosted storage later (S3-compatible, managed Postgres).

## Users

Two primary users, weighted equally:

- **Accountants and data-entry staff** at factories and businesses. Trained in Tally-style accounting, they enter vouchers for hours a day and need speed, keyboard flow and zero ambiguity.
- **Business owners and managers.** They know less accounting and log in to check cash, dues, profit and GST position, approve, and download reports.

Users include the owner's own companies **and external customers** (unrelated organisations) on the same deployment, so access control is per organisation, per company and per role.

## Product Purpose

A standalone, India-first accounting application (a Tally alternative) that is also the shared accounting core for the owner's family of factory software. Factory apps post invoices and bills through its API, and accountants run complete books in its UI. Success means an accountant can run a company's full books here and an owner can understand their position in seconds.

## Positioning

Unlike Tally, it is web-based, works on mobile, and is designed to be easy on the eye and approachable for non-accountants. It is also the native ledger behind the owner's factory apps, so books update as factories invoice, with no syncing or re-entry.

## Operating Context

- Long data-entry sessions on office desktops and laptops, plus **full voucher entry on phones** (not just viewing).
- Users are used to Tally conventions: voucher types (Contra F4, Payment F5, Receipt F6, Journal F7, Sales F8, Purchase F9), Dr/Cr, groups/ledgers, Indian FY April–March, lakh/crore number format.
- One organisation can hold many companies; one company can hold **multiple GSTINs** (one per state registration).

## Capabilities and Constraints

- Phase 1 covers full core accounting:
  - masters and all standard vouchers;
  - bill-wise tracking, cost centres, budgets and credit limits;
  - bank reconciliation;
  - GST (multi-GSTIN) and TDS;
  - all financial reports with drill-down;
  - period lock;
  - users and roles with an audit Edit Log;
  - an integration API.
- Not in phase 1: inventory, payroll, multi-currency.
- The Edit Log is legally mandatory and cannot be disabled.
- Money is always exact decimal, never floating point, and books must never be unbalanced.
- No Tally data import (confirmed): companies start with opening balances entered in FileIt.

## Brand Commitments

The product is called **FileIt** (named on 15 December 2026; before that, the working name was Bahi, which technical identifiers such as `bahi_app` and `@bahi/shared` still use). The palette and logo are to be set by the design system and can be swapped through tokens.

User's binding visual brief:
- a clear, readable sans-serif with appropriate weights;
- soft colours;
- a clear visual hierarchy in both colour and type size;
- easy on the eye, unlike Tally;
- very user friendly.

## Evidence on Hand

No real customers, data, testimonials or logos yet. Sample figures in mockups are illustrative and must be labelled as such, never presented as real.

## Product Principles

1. **The books are always right.** Correctness and auditability outrank convenience, and every change is traceable.
2. **Fast for experts, clear for owners.** Keyboard-first entry for accountants; plain-language summaries for owners.
3. **Calm by default.** Long sessions should not tire the eyes. Colour carries meaning (status, Dr/Cr, overdue), not decoration.
4. **Familiar where it counts.** Keep the Tally mental model (vouchers, groups, F-keys) and remove Tally's friction.
5. **One ledger for the ecosystem.** The UI and the API see the same truth.

## Accessibility & Inclusion

- WCAG 2.2 AA contrast, even within the soft palette.
- Full keyboard operation.
- Touch targets of at least 44px on mobile.
- Figures use tabular numerals.
- Dr/Cr and status are never conveyed by colour alone.
