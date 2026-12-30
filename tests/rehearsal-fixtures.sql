create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
create trigger on_auth_user_created_billing_profile after insert on auth.users for each row execute function public.handle_new_user_billing_profile();
create trigger on_auth_user_created_credits after insert on auth.users for each row execute function public.handle_new_user_credits();
create trigger on_auth_user_email_updated after update of email on auth.users for each row execute function public.handle_auth_user_email_updated();
insert into auth.users(email, email_confirmed_at) values ('fixture@example.invalid',now()),('unverified@example.invalid',null);
