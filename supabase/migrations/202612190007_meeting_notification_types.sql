-- Commit enum labels separately before a constraint or policy uses them.
begin;
alter type public.app_notification_type add value 'meeting_output_submitted';
alter type public.app_notification_type add value 'meeting_output_resubmitted';
alter type public.app_notification_type add value 'meeting_output_returned';
alter type public.app_notification_type add value 'meeting_output_approved';
commit;
