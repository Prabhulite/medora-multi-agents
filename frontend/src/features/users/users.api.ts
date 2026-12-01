import { api } from '../../lib/api';
import type {
  ApiResponse,
  CreateUserPayload,
  UpdateUserPayload,
  User,
} from '../../types';

export const usersApi = {
  list: async () => {
    const { data } = await api.get<ApiResponse<User[]>>('/users');
    return data.data;
  },
  getById: async (id: number) => {
    const { data } = await api.get<ApiResponse<User>>(`/users/${id}`);
    return data.data;
  },
  /** The next free employee ID (EMP-0001, ...), filled in for a new user. */
  nextEmployeeId: async () => {
    const { data } = await api.get<ApiResponse<{ employeeId: string }>>('/users/next-employee-id');
    return data.data.employeeId;
  },
  /** A free username made from the name (Ravi Kumar → ravi.kumar, or ravi.kumar2 if taken). */
  usernameSuggestion: async (name: string) => {
    const { data } = await api.get<ApiResponse<{ username: string }>>('/users/username-suggestion', { params: { name } });
    return data.data.username;
  },
  /** `initialPassword` comes back only when the server generated the first password. */
  create: async (payload: CreateUserPayload) => {
    const { data } = await api.post<ApiResponse<User & { initialPassword?: string }>>('/users', payload);
    return data.data;
  },
  update: async (id: number, payload: UpdateUserPayload) => {
    const { data } = await api.put<ApiResponse<User>>(`/users/${id}`, payload);
    return data.data;
  },
  resetTwoStep: async (id: number) => {
    await api.post(`/auth/two-step/reset/${id}`);
  },
  remove: async (id: number) => {
    await api.delete(`/users/${id}`);
  },
};
