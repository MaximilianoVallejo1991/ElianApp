import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    interceptors: { response: { use: vi.fn() } },
  },
}));

vi.mock('axios', () => ({
  default: { create: () => mockApi },
}));

const { membershipService, claimService } = await import('../api.js');

beforeEach(() => {
  mockApi.get.mockClear();
  mockApi.post.mockClear();
  mockApi.patch.mockClear();
});

describe('membershipService — placeholder methods', () => {
  it('addPlaceholder posts the nickName to the placeholder endpoint', () => {
    membershipService.addPlaceholder('1', 'Carlos');
    expect(mockApi.post).toHaveBeenCalledWith('/groups/1/members/placeholder', {
      nickName: 'Carlos',
    });
  });

  it('renamePlaceholder patches the nickName on the member name endpoint', () => {
    membershipService.renamePlaceholder('1', '42', 'Carlitos');
    expect(mockApi.patch).toHaveBeenCalledWith('/groups/1/members/42/name', {
      nickName: 'Carlitos',
    });
  });

  it('generateClaimLink posts to the claim-link endpoint with no body', () => {
    membershipService.generateClaimLink('1', '42');
    expect(mockApi.post).toHaveBeenCalledWith('/groups/1/members/42/claim-link');
  });
});

describe('claimService', () => {
  it('validate gets the claim token', () => {
    claimService.validate('tok123');
    expect(mockApi.get).toHaveBeenCalledWith('/claims/tok123');
  });

  it('consume posts email, password and nickName to the claim token endpoint', () => {
    claimService.consume('tok123', {
      email: 'carlos@example.com',
      password: 'secret1',
      nickName: 'Carlos123',
    });
    expect(mockApi.post).toHaveBeenCalledWith('/claims/tok123', {
      email: 'carlos@example.com',
      password: 'secret1',
      nickName: 'Carlos123',
    });
  });
});
