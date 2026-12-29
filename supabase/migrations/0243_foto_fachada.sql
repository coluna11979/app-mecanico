-- Foto da fachada da oficina no cadastro (opcional): novo doc_type 'facade'.
alter table public.approval_messages drop constraint if exists approval_messages_doc_type_check;
alter table public.approval_messages add constraint approval_messages_doc_type_check
  check (doc_type is null or doc_type in ('id_front', 'id_back', 'address_proof', 'cnpj_card', 'facade'));
