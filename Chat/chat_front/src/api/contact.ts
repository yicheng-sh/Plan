import { httpClient } from '@/api/http';
import type { ApiEnvelope } from '@/types/auth';
import type {
  AddContactPayload,
  ContactItem,
  ContactStatus,
  CreateFriendRequestPayload,
  CreateFriendRequestResponse,
  FriendRequestListResponse,
  PublicUserSummary,
  RespondFriendRequestResponse
} from '@/types/contact';

export async function searchUserByExactUsername(username: string): Promise<PublicUserSummary> {
  const res = await httpClient.get<ApiEnvelope<PublicUserSummary>>('/users/search', {
    params: { username: username.trim() }
  });
  return res.data.data;
}

export async function fetchContacts(): Promise<ContactItem[]> {
  const res = await httpClient.get<ApiEnvelope<ContactItem[]>>('/contacts');
  return res.data.data ?? [];
}

export async function addContact(payload: AddContactPayload): Promise<ContactItem> {
  const res = await httpClient.post<ApiEnvelope<ContactItem>>('/contacts', payload);
  return res.data.data;
}

export async function createFriendRequest(
  payload: CreateFriendRequestPayload
): Promise<CreateFriendRequestResponse> {
  const res = await httpClient.post<ApiEnvelope<CreateFriendRequestResponse>>(
    '/contacts/requests',
    payload
  );
  return res.data.data;
}

export async function fetchFriendRequests(): Promise<FriendRequestListResponse> {
  const res = await httpClient.get<ApiEnvelope<FriendRequestListResponse>>('/contacts/requests');
  return {
    incoming: res.data.data?.incoming ?? [],
    outgoing: res.data.data?.outgoing ?? []
  };
}

export async function respondFriendRequest(
  requestId: number,
  action: 'accept' | 'reject'
): Promise<RespondFriendRequestResponse> {
  const res = await httpClient.post<ApiEnvelope<RespondFriendRequestResponse>>(
    `/contacts/requests/${requestId}/respond`,
    { action }
  );
  return res.data.data;
}

export async function updateContactStatus(peerId: number, status: ContactStatus): Promise<ContactItem> {
  const res = await httpClient.patch<ApiEnvelope<ContactItem>>(`/contacts/${peerId}`, { status });
  return res.data.data;
}

export async function deleteContact(peerId: number): Promise<void> {
  await httpClient.delete<ApiEnvelope<{ deleted: boolean; peer_id: number }>>(`/contacts/${peerId}`);
}
