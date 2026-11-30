import { log } from '../config/logger';
// src/services/community.service.ts
import { randomUUID } from 'crypto';
import { prisma } from '../config/database';
import type { CommunityVisibility, CommunityMemberRole, PostType, CommunitySection } from '@prisma/client';
import * as notificationService from './notification.service';
import * as emailService from './email.service';
import { SECTION_CONFIG } from '../config/communitySections';
import { isTrustedHtmlUploadUrl } from '../config/upload.config';

// ============= HELPERS =============

const RARITY_RANK: Record<string, number> = {
    legendary: 4,
    epic: 3,
    rare: 2,
    common: 1,
};

function extractRareBadge(achievements: any[]): any {
    if (!achievements || achievements.length === 0) return null;
    const best = achievements.reduce((prev: any, cur: any) => {
        const pr = RARITY_RANK[prev?.achievement?.rarity] ?? 0;
        const cr = RARITY_RANK[cur?.achievement?.rarity] ?? 0;
        return cr > pr ? cur : prev;
    });
    if (!best?.achievement) return null;
    return { icon: best.achievement.icon, rarity: best.achievement.rarity, name: best.achievement.name };
}

/** Select fragment for author profile that includes achievements for badge computation. */
const AUTHOR_PROFILE_SELECT = {
    username: true,
    avatar_url: true,
    verified_investor: true,
    level: true,
    current_streak: true,
    achievements: {
        select: {
            achievement: {
                select: { icon: true, rarity: true, name: true },
            },
        },
    },
};

/** Replaces the achievements array with a single rare_badge field. */
function withRareBadge(author: any): any {
    if (!author?.profile) return author;
    const { achievements, ...profileRest } = author.profile;
    return {
        ...author,
        profile: {
            ...profileRest,
            rare_badge: extractRareBadge(achievements ?? []),
        },
    };
}

// ============= TYPES =============

export interface CreateCommunityDto {
    name: string;
    description?: string;
    avatar_url?: string;
    banner_url?: string;
    visibility?: CommunityVisibility;
    rules?: Array<{ title: string; description: string }>;
    category?: string;
    tags?: string[];
    settings?: {
        allow_posts?: boolean;
        require_post_approval?: boolean;
        min_level?: number;
        allow_invitations?: boolean;
    };
}

export interface UpdateCommunityDto extends Partial<CreateCommunityDto> { }

export interface TaskItem {
    id: string;
    text: string;
    order: number;
}

export interface SurveyMeta {
    survey_type: 'multiple_choice' | 'open';
    question: string;
    options?: string[];          // pour multiple_choice
    responses_public: boolean;
}

export interface PostMetadata {
    tasks?: TaskItem[];
    survey?: SurveyMeta;
    achievement?: Record<string, unknown>;
    is_html?: boolean;      // contenu riche (admin) à rendre en HTML sanitisé (inline, legacy)
    html_url?: string;      // fichier HTML uploadé (rendu sur une page dédiée)
    unlock_level?: number;  // niveau requis pour débloquer fichiers (Récaps)
    locked?: boolean;       // calculé à la lecture si le viewer n'a pas le niveau
}

export interface PostAttachment {
    url: string;
    name: string;
    size?: number;
}

export interface CreateCommunityPostDto {
    type?: PostType;
    content: string;
    title?: string;
    section?: CommunitySection;
    stock_symbol?: string;
    stock_price?: number;
    stock_change?: number;
    images?: string[];
    video_url?: string;
    attachments?: PostAttachment[];
    tags?: string[];
    metadata?: PostMetadata;
}

// ============= HELPER FUNCTIONS =============

function generateSlug(name: string): string {
    return name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '') // Remove accents
        .replace(/[^a-z0-9\s-]/g, '') // Remove special chars
        .replace(/\s+/g, '-') // Replace spaces with -
        .replace(/-+/g, '-') // Replace multiple - with single -
        .trim();
}

async function generateUniqueSlug(name: string): Promise<string> {
    let slug = generateSlug(name);
    let counter = 0;
    let uniqueSlug = slug;

    while (await prisma.community.findUnique({ where: { slug: uniqueSlug } })) {
        counter++;
        uniqueSlug = `${slug}-${counter}`;
    }

    return uniqueSlug;
}

// ============= COMMUNITY CRUD =============

/**
 * Create a new community
 */
export async function createCommunity(creatorId: string, data: CreateCommunityDto) {
    const slug = await generateUniqueSlug(data.name);

    // Create community with creator as owner member
    const community = await prisma.community.create({
        data: {
            creator_id: creatorId,
            name: data.name,
            slug,
            description: data.description,
            avatar_url: data.avatar_url,
            banner_url: data.banner_url,
            visibility: data.visibility || 'PUBLIC',
            rules: data.rules || [],
            category: data.category,
            tags: data.tags || [],
            settings: data.settings || {
                allow_posts: true,
                require_post_approval: false,
                min_level: 0,
                allow_invitations: true,
            },
            members_count: 1,
        },
        include: {
            creator: {
                select: {
                    id: true,
                    name: true,
                    lastname: true,
                    profile: {
                        select: {
                            username: true,
                            avatar_url: true,
                        },
                    },
                },
            },
        },
    });

    // Add creator as OWNER member
    await prisma.communityMember.create({
        data: {
            community_id: community.id,
            user_id: creatorId,
            role: 'OWNER',
        },
    });

    return community;
}

/**
 * Update a community
 */
export async function updateCommunity(communityId: string, userId: string, data: UpdateCommunityDto) {
    // Check if user is owner or admin
    const membership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: userId,
            },
        },
    });

    if (!membership || !['OWNER', 'ADMIN'].includes(membership.role)) {
        throw new Error('You do not have permission to update this community');
    }

    // If name changed, update slug
    let updateData: any = { ...data };
    if (data.name) {
        const existingCommunity = await prisma.community.findUnique({ where: { id: communityId } });
        if (existingCommunity && existingCommunity.name !== data.name) {
            updateData.slug = await generateUniqueSlug(data.name);
        }
    }

    const community = await prisma.community.update({
        where: { id: communityId },
        data: updateData,
        include: {
            creator: {
                select: {
                    id: true,
                    name: true,
                    lastname: true,
                    profile: {
                        select: {
                            username: true,
                            avatar_url: true,
                        },
                    },
                },
            },
            _count: {
                select: {
                    members: true,
                    posts: true,
                },
            },
        },
    });

    return community;
}

/**
 * Delete a community (owner only)
 */
export async function deleteCommunity(communityId: string, userId: string) {
    const community = await prisma.community.findUnique({
        where: { id: communityId },
    });

    if (!community) {
        throw new Error('Community not found');
    }

    if (community.creator_id !== userId) {
        throw new Error('Only the creator can delete this community');
    }

    // Delete all related data
    await prisma.communityPostComment.deleteMany({
        where: { post: { community_id: communityId } },
    });
    await prisma.communityPostLike.deleteMany({
        where: { post: { community_id: communityId } },
    });
    await prisma.communityPost.deleteMany({
        where: { community_id: communityId },
    });
    await prisma.communityJoinRequest.deleteMany({
        where: { community_id: communityId },
    });
    await prisma.communityMember.deleteMany({
        where: { community_id: communityId },
    });
    await prisma.community.delete({
        where: { id: communityId },
    });

    return { success: true };
}

/**
 * Get community by ID or slug
 */
export async function getCommunity(idOrSlug: string, viewerId?: string) {
    // Check if idOrSlug is a valid MongoDB ObjectID (24 hex characters)
    const isValidObjectId = /^[a-fA-F0-9]{24}$/.test(idOrSlug);

    const community = await prisma.community.findFirst({
        where: {
            ...(isValidObjectId
                ? { OR: [{ id: idOrSlug }, { slug: idOrSlug }] }
                : { slug: idOrSlug }
            ),
            is_active: true,
        },
        include: {
            creator: {
                select: {
                    id: true,
                    name: true,
                    lastname: true,
                    profile: {
                        select: {
                            username: true,
                            avatar_url: true,
                            verified_investor: true,
                        },
                    },
                },
            },
            _count: {
                select: {
                    members: true,
                    posts: true,
                },
            },
        },
    });

    if (!community) {
        throw new Error('Community not found');
    }

    // Check if secret community and viewer is not a member
    if (community.visibility === 'SECRET' && viewerId) {
        const isMember = await prisma.communityMember.findUnique({
            where: {
                community_id_user_id: {
                    community_id: community.id,
                    user_id: viewerId,
                },
            },
        });

        if (!isMember) {
            throw new Error('Community not found');
        }
    } else if (community.visibility === 'SECRET' && !viewerId) {
        throw new Error('Community not found');
    }

    // Get viewer's membership status
    let membership = null;
    let pendingRequest = null;
    if (viewerId) {
        membership = await prisma.communityMember.findUnique({
            where: {
                community_id_user_id: {
                    community_id: community.id,
                    user_id: viewerId,
                },
            },
        });

        if (!membership) {
            pendingRequest = await prisma.communityJoinRequest.findUnique({
                where: {
                    community_id_user_id: {
                        community_id: community.id,
                        user_id: viewerId,
                    },
                },
            });
        }
    }

    return {
        ...community,
        isMember: !!membership,
        memberRole: membership?.role || null,
        hasPendingRequest: pendingRequest?.status === 'PENDING',
    };
}

/**
 * List communities with filters
 */
export async function listCommunities(
    page: number = 1,
    limit: number = 20,
    options: {
        category?: string;
        search?: string;
        visibility?: CommunityVisibility;
        featured?: boolean;
        userId?: string; // To check membership
    } = {}
) {
    const skip = (page - 1) * limit;

    const where: any = {
        is_active: true,
        visibility: { not: 'SECRET' }, // Don't show secret communities in list
    };

    if (options.category) {
        where.category = options.category;
    }

    if (options.search) {
        where.OR = [
            { name: { contains: options.search, mode: 'insensitive' } },
            { description: { contains: options.search, mode: 'insensitive' } },
        ];
    }

    if (options.visibility) {
        where.visibility = options.visibility;
    }

    if (options.featured) {
        where.is_featured = true;
    }

    const [communities, total] = await Promise.all([
        prisma.community.findMany({
            where,
            skip,
            take: limit,
            orderBy: [{ is_featured: 'desc' }, { members_count: 'desc' }, { created_at: 'desc' }],
            include: {
                creator: {
                    select: {
                        id: true,
                        name: true,
                        lastname: true,
                        profile: {
                            select: {
                                username: true,
                                avatar_url: true,
                            },
                        },
                    },
                },
                _count: {
                    select: {
                        members: true,
                        posts: true,
                    },
                },
            },
        }),
        prisma.community.count({ where }),
    ]);

    // Check membership for each community if userId provided
    let communitiesWithMembership = communities;
    if (options.userId) {
        const memberships = await prisma.communityMember.findMany({
            where: {
                user_id: options.userId,
                community_id: { in: communities.map((c) => c.id) },
            },
            select: { community_id: true, role: true },
        });

        const membershipMap = new Map(memberships.map((m) => [m.community_id, m.role]));

        communitiesWithMembership = communities.map((c) => ({
            ...c,
            isMember: membershipMap.has(c.id),
            memberRole: membershipMap.get(c.id) || null,
        }));
    }

    return {
        data: communitiesWithMembership,
        total,
        page,
        totalPages: Math.ceil(total / limit),
    };
}

/**
 * Get user's communities (created + joined)
 */
export async function getUserCommunities(userId: string, page: number = 1, limit: number = 20) {
    const skip = (page - 1) * limit;

    const [memberships, total] = await Promise.all([
        prisma.communityMember.findMany({
            where: { user_id: userId },
            skip,
            take: limit,
            orderBy: { joined_at: 'desc' },
            include: {
                community: {
                    include: {
                        creator: {
                            select: {
                                id: true,
                                name: true,
                                lastname: true,
                                profile: {
                                    select: {
                                        username: true,
                                        avatar_url: true,
                                    },
                                },
                            },
                        },
                        _count: {
                            select: {
                                members: true,
                                posts: true,
                            },
                        },
                    },
                },
            },
        }),
        prisma.communityMember.count({
            where: { user_id: userId },
        }),
    ]);

    return {
        data: memberships.map((m) => ({
            ...m.community,
            memberRole: m.role,
            joinedAt: m.joined_at,
        })),
        total,
        page,
        totalPages: Math.ceil(total / limit),
    };
}

// ============= MEMBERSHIP MANAGEMENT =============

/**
 * Join a community (for public communities)
 */
export async function joinCommunity(communityId: string, userId: string) {
    const community = await prisma.community.findUnique({
        where: { id: communityId },
    });

    if (!community || !community.is_active) {
        throw new Error('Community not found');
    }

    // Check if already a member
    const existingMember = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: userId,
            },
        },
    });

    if (existingMember) {
        throw new Error('You are already a member of this community');
    }

    // Check visibility
    if (community.visibility === 'SECRET') {
        throw new Error('This community requires an invitation to join');
    }

    if (community.visibility === 'PRIVATE') {
        // Create a join request instead
        const existingRequest = await prisma.communityJoinRequest.findUnique({
            where: {
                community_id_user_id: {
                    community_id: communityId,
                    user_id: userId,
                },
            },
        });

        if (existingRequest) {
            if (existingRequest.status === 'PENDING') {
                throw new Error('You already have a pending request to join this community');
            }
            if (existingRequest.status === 'REJECTED') {
                throw new Error('Your request to join this community was rejected');
            }
        }

        const request = await prisma.communityJoinRequest.create({
            data: {
                community_id: communityId,
                user_id: userId,
            },
        });

        // Notify community owner
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { name: true, lastname: true },
        });

        if (user) {
            notificationService
                .createNotification({
                    userId: community.creator_id,
                    type: 'JOIN_REQUEST',
                    title: 'Nouvelle demande d\'adhésion',
                    message: `${user.name} ${user.lastname} souhaite rejoindre ${community.name}`,
                    actorId: userId,
                    metadata: { communityId: community.id, communityName: community.name },
                })
                .catch((err) => log.error('Error notifying join request:', err));
        }

        return { status: 'pending', request };
    }

    // Public community - join directly
    const member = await prisma.communityMember.create({
        data: {
            community_id: communityId,
            user_id: userId,
            role: 'MEMBER',
        },
    });

    // Update member count
    await prisma.community.update({
        where: { id: communityId },
        data: { members_count: { increment: 1 } },
    });

    // Notify community owner
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, lastname: true },
    });

    if (user) {
        notificationService
            .createNotification({
                userId: community.creator_id,
                type: 'COMMUNITY_JOIN',
                title: 'Nouveau membre',
                message: `${user.name} ${user.lastname} a rejoint ${community.name}`,
                actorId: userId,
                metadata: { communityId: community.id, communityName: community.name },
            })
            .catch((err) => log.error('Error notifying community join:', err));
    }

    return { status: 'joined', member };
}

/**
 * Leave a community
 */
export async function leaveCommunity(communityId: string, userId: string) {
    const membership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: userId,
            },
        },
    });

    if (!membership) {
        throw new Error('You are not a member of this community');
    }

    if (membership.role === 'OWNER') {
        throw new Error('The owner cannot leave the community. Transfer ownership or delete the community instead.');
    }

    await prisma.communityMember.delete({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: userId,
            },
        },
    });

    // Update member count
    await prisma.community.update({
        where: { id: communityId },
        data: { members_count: { decrement: 1 } },
    });

    return { success: true };
}

/**
 * Process join request (approve/reject)
 */
export async function processJoinRequest(
    requestId: string,
    processorId: string,
    action: 'approve' | 'reject',
    rejectReason?: string
) {
    const request = await prisma.communityJoinRequest.findUnique({
        where: { id: requestId },
        include: {
            community: true,
            user: {
                select: { id: true, name: true, lastname: true },
            },
        },
    });

    if (!request) {
        throw new Error('Join request not found');
    }

    if (request.status !== 'PENDING') {
        throw new Error('This request has already been processed');
    }

    // Check if processor has permission
    const processorMembership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: request.community_id,
                user_id: processorId,
            },
        },
    });

    if (!processorMembership || !['OWNER', 'ADMIN'].includes(processorMembership.role)) {
        throw new Error('You do not have permission to process join requests');
    }

    if (action === 'approve') {
        // Update request
        await prisma.communityJoinRequest.update({
            where: { id: requestId },
            data: {
                status: 'APPROVED',
                processed_by: processorId,
                processed_at: new Date(),
            },
        });

        // Add member
        await prisma.communityMember.create({
            data: {
                community_id: request.community_id,
                user_id: request.user_id,
                role: 'MEMBER',
            },
        });

        // Update member count
        await prisma.community.update({
            where: { id: request.community_id },
            data: { members_count: { increment: 1 } },
        });

        // Notify user
        notificationService
            .createNotification({
                userId: request.user_id,
                type: 'JOIN_APPROVED',
                title: 'Demande approuvée',
                message: `Votre demande pour rejoindre ${request.community.name} a été approuvée`,
                actorId: processorId,
                metadata: { communityId: request.community_id, communityName: request.community.name },
            })
            .catch((err) => log.error('Error notifying join approved:', err));

        return { status: 'approved' };
    } else {
        // Reject
        await prisma.communityJoinRequest.update({
            where: { id: requestId },
            data: {
                status: 'REJECTED',
                processed_by: processorId,
                processed_at: new Date(),
                reject_reason: rejectReason,
            },
        });

        // Notify user
        notificationService
            .createNotification({
                userId: request.user_id,
                type: 'JOIN_REJECTED',
                title: 'Demande refusée',
                message: `Votre demande pour rejoindre ${request.community.name} a été refusée`,
                actorId: processorId,
                metadata: { communityId: request.community_id, reason: rejectReason },
            })
            .catch((err) => log.error('Error notifying join rejected:', err));

        return { status: 'rejected' };
    }
}

/**
 * Get pending join requests for a community
 */
export async function getPendingJoinRequests(communityId: string, userId: string, page: number = 1, limit: number = 20) {
    // Check if user has permission
    const membership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: userId,
            },
        },
    });

    if (!membership || !['OWNER', 'ADMIN'].includes(membership.role)) {
        throw new Error('You do not have permission to view join requests');
    }

    const skip = (page - 1) * limit;

    const [requests, total] = await Promise.all([
        prisma.communityJoinRequest.findMany({
            where: {
                community_id: communityId,
                status: 'PENDING',
            },
            skip,
            take: limit,
            orderBy: { created_at: 'desc' },
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        lastname: true,
                        profile: {
                            select: {
                                username: true,
                                avatar_url: true,
                                level: true,
                                verified_investor: true,
                            },
                        },
                    },
                },
            },
        }),
        prisma.communityJoinRequest.count({
            where: {
                community_id: communityId,
                status: 'PENDING',
            },
        }),
    ]);

    return {
        data: requests,
        total,
        page,
        totalPages: Math.ceil(total / limit),
    };
}

/**
 * Update member role
 */
export async function updateMemberRole(
    communityId: string,
    memberId: string,
    newRole: CommunityMemberRole,
    updaterId: string
) {
    // Check updater permissions
    const updaterMembership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: updaterId,
            },
        },
    });

    if (!updaterMembership || updaterMembership.role !== 'OWNER') {
        throw new Error('Only the owner can change member roles');
    }

    // Cannot change own role as owner
    if (memberId === updaterId) {
        throw new Error('Cannot change your own role');
    }

    // Cannot make someone else owner (must transfer ownership)
    if (newRole === 'OWNER') {
        throw new Error('Use transfer ownership to change the owner');
    }

    const member = await prisma.communityMember.update({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: memberId,
            },
        },
        data: { role: newRole },
    });

    return member;
}

/**
 * Remove a member from community
 */
export async function removeMember(communityId: string, memberId: string, removerId: string) {
    // Check remover permissions
    const removerMembership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: removerId,
            },
        },
    });

    if (!removerMembership || !['OWNER', 'ADMIN'].includes(removerMembership.role)) {
        throw new Error('You do not have permission to remove members');
    }

    const targetMembership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: memberId,
            },
        },
    });

    if (!targetMembership) {
        throw new Error('Member not found');
    }

    // Cannot remove owner
    if (targetMembership.role === 'OWNER') {
        throw new Error('Cannot remove the owner');
    }

    // Admins can only be removed by owner
    if (targetMembership.role === 'ADMIN' && removerMembership.role !== 'OWNER') {
        throw new Error('Only the owner can remove admins');
    }

    await prisma.communityMember.delete({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: memberId,
            },
        },
    });

    // Update member count
    await prisma.community.update({
        where: { id: communityId },
        data: { members_count: { decrement: 1 } },
    });

    return { success: true };
}

/**
 * Get community members list
 */
export async function getCommunityMembers(communityId: string, page: number = 1, limit: number = 20, role?: CommunityMemberRole) {
    const skip = (page - 1) * limit;

    const where: any = { community_id: communityId };
    if (role) {
        where.role = role;
    }

    const [members, total] = await Promise.all([
        prisma.communityMember.findMany({
            where,
            skip,
            take: limit,
            orderBy: [{ role: 'asc' }, { joined_at: 'asc' }],
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        lastname: true,
                        profile: {
                            select: {
                                username: true,
                                avatar_url: true,
                                level: true,
                                verified_investor: true,
                                country: true,
                            },
                        },
                    },
                },
            },
        }),
        prisma.communityMember.count({ where }),
    ]);

    return {
        data: members,
        total,
        page,
        totalPages: Math.ceil(total / limit),
    };
}

// ============= COMMUNITY POSTS =============

/**
 * Create a post in a community
 */
export async function createCommunityPost(communityId: string, authorId: string, postData: CreateCommunityPostDto) {
    // Check if member
    const membership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: communityId,
                user_id: authorId,
            },
        },
    });

    if (!membership) {
        throw new Error('You must be a member to post in this community');
    }

    if (membership.is_muted) {
        throw new Error('You are muted in this community');
    }

    const community = await prisma.community.findUnique({
        where: { id: communityId },
    });

    if (!community) {
        throw new Error('Community not found');
    }

    const settings = (community.settings ?? {}) as Record<string, unknown>;
    const requireApproval = settings.require_post_approval && !['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role);

    // Manager = admin plateforme OU propriétaire/admin de la communauté
    const author = await prisma.user.findUnique({ where: { id: authorId }, select: { role: true } });
    const isManager = author?.role === 'admin' || ['OWNER', 'ADMIN'].includes(membership.role);

    // ===== Application des règles de rubrique (sections) =====
    let metadata: PostMetadata | undefined = postData.metadata;
    let attachments = postData.attachments;
    let videoUrl = postData.video_url;
    let images = postData.images;

    if (postData.section) {
        const cfg = SECTION_CONFIG[postData.section];
        if (!cfg) throw new Error('Rubrique invalide');

        // Permission d'écriture
        if (cfg.write === 'admin' && !isManager) {
            throw new Error('Seul l\'administrateur peut publier dans cette rubrique');
        }
        // 'members' et 'everyone' : tout membre peut poster (déjà vérifié plus haut)

        // Types de post autorisés pour les membres non-managers
        if (!isManager && cfg.memberPostTypes.length > 0 && postData.type) {
            if (!cfg.memberPostTypes.includes(postData.type)) {
                throw new Error('Ce type de publication n\'est pas autorisé dans cette rubrique');
            }
        }

        // Médias autorisés
        if (!cfg.allowVideo) videoUrl = undefined;
        if (!cfg.allowImages) images = [];
        if (!cfg.allowPdf) attachments = undefined;

        // Contenu HTML réservé aux managers, et seulement si la rubrique l'autorise
        metadata = { ...(metadata ?? {}) };
        metadata.is_html = !!(cfg.adminHtml && isManager && metadata.is_html);

        // Déblocage par niveau (Récaps) : conservé seulement si la rubrique est gated
        if (!cfg.levelGated) {
            delete metadata.unlock_level;
        }
    }

    // Fichier HTML riche (rendu sur une page dédiée) : réservé aux managers, dans une rubrique
    // qui l'autorise, et uniquement pour un fichier issu de notre propre upload.
    // S'applique avec ou sans rubrique — `metadata` vient tel quel du client.
    if (metadata && typeof metadata === 'object' && 'html_url' in metadata) {
        const sectionAllowsHtml = !postData.section || SECTION_CONFIG[postData.section]?.adminHtml === true;
        if (!isManager || !sectionAllowsHtml || metadata.html_url == null || metadata.html_url === '') {
            metadata = { ...metadata };
            delete metadata.html_url;
        } else if (!isTrustedHtmlUploadUrl(metadata.html_url)) {
            throw new Error('Fichier HTML invalide : importez-le depuis le bouton prévu à cet effet.');
        }
    }

    const post = await prisma.communityPost.create({
        data: {
            community_id: communityId,
            author_id: authorId,
            type: postData.type || 'OPINION',
            content: postData.content,
            title: postData.title,
            section: postData.section,
            stock_symbol: postData.stock_symbol,
            stock_price: postData.stock_price,
            stock_change: postData.stock_change,
            images: images || [],
            video_url: videoUrl,
            attachments: (attachments ?? undefined) as any,
            tags: postData.tags || [],
            metadata: (metadata ?? undefined) as any,
            is_approved: !requireApproval,
        },
        include: {
            author: {
                select: {
                    id: true,
                    name: true,
                    lastname: true,
                    profile: { select: AUTHOR_PROFILE_SELECT },
                },
            },
            community: {
                select: {
                    id: true,
                    name: true,
                    slug: true,
                },
            },
        },
    });

    const postWithBadge = { ...post, author: withRareBadge(post.author) };

    // Update post count
    await prisma.community.update({
        where: { id: communityId },
        data: { posts_count: { increment: 1 } },
    });

    // Notify community members about new post (only if approved)
    if (!requireApproval && post.community) {
        notificationService
            .notifyCommunityNewPost(
                communityId,
                post.community.name,
                post.community.slug,
                post.id,
                authorId,
                `${post.author.name} ${post.author.lastname}`,
                postData.title
            )
            .catch((err) => log.error('Error notifying community post:', err));

        // Email aux membres selon la politique de la rubrique
        if (postData.section) {
            const cfg = SECTION_CONFIG[postData.section];
            const shouldEmail =
                cfg.emailOnPost === 'all' ||
                (cfg.emailOnPost === 'admin_only' && isManager);

            if (shouldEmail) {
                emailService
                    .broadcastCommunityPostEmail({
                        communityId,
                        communityName: post.community.name,
                        communitySlug: post.community.slug,
                        sectionKey: postData.section,
                        postTitle: postData.title || null,
                        postContent: postData.content,
                        authorName: `${post.author.name} ${post.author.lastname}`,
                        excludeUserId: authorId,
                    })
                    .catch((err) => log.error('Error broadcasting community post email:', err));
            }
        }
    }

    // Always notify platform admins about new community posts for review
    notificationService
        .notifyAdminsNewCommunityPost(
            communityId,
            post.community?.name || 'Unknown',
            post.community?.slug || '',
            post.id,
            authorId,
            `${post.author.name} ${post.author.lastname}`,
            postData.content
        )
        .catch((err) => log.error('Error notifying admins:', err));

    return postWithBadge;
}

/**
 * Get community posts
 */
export async function getCommunityPosts(
    communityId: string,
    page: number = 1,
    limit: number = 10,
    viewerId?: string,
    section?: CommunitySection
) {
    const skip = (page - 1) * limit;

    // Check if viewer is a member (for private communities)
    const community = await prisma.community.findUnique({
        where: { id: communityId },
    });

    if (!community) {
        throw new Error('Community not found');
    }

    if (community.visibility !== 'PUBLIC' && viewerId) {
        const isMember = await prisma.communityMember.findUnique({
            where: {
                community_id_user_id: {
                    community_id: communityId,
                    user_id: viewerId,
                },
            },
        });

        if (!isMember) {
            throw new Error('You must be a member to view posts in this community');
        }
    } else if (community.visibility !== 'PUBLIC' && !viewerId) {
        throw new Error('You must be logged in to view posts in this community');
    }

    const postWhere = {
        community_id: communityId,
        is_approved: true,
        is_hidden: false,
        ...(section ? { section } : {}),
    };

    const [posts, total] = await Promise.all([
        prisma.communityPost.findMany({
            where: postWhere,
            skip,
            take: limit,
            orderBy: [{ is_pinned: 'desc' }, { created_at: 'desc' }],
            include: {
                author: {
                    select: {
                        id: true,
                        name: true,
                        lastname: true,
                        profile: { select: AUTHOR_PROFILE_SELECT },
                    },
                },
                _count: {
                    select: {
                        likes: true,
                        comments: true,
                    },
                },
            },
        }),
        prisma.communityPost.count({ where: postWhere }),
    ]);

    // Check if viewer has liked posts
    let postsWithLikeStatus = posts.map((post) => ({ ...post, author: withRareBadge(post.author) }));
    if (viewerId) {
        const likedPostIds = await prisma.communityPostLike.findMany({
            where: {
                user_id: viewerId,
                post_id: { in: posts.map((p) => p.id) },
            },
            select: { post_id: true },
        });
        const likedSet = new Set(likedPostIds.map((l) => l.post_id));

        postsWithLikeStatus = postsWithLikeStatus.map((post) => ({
            ...post,
            hasLiked: likedSet.has(post.id),
        }));
    }

    // Déblocage par niveau (Récaps) : masquer fichiers/vidéo si le viewer n'a pas le niveau requis
    const gatedPosts = await applyLevelGating(postsWithLikeStatus, viewerId, communityId);

    return {
        data: gatedPosts,
        total,
        page,
        totalPages: Math.ceil(total / limit),
    };
}

/**
 * Récupère un post unique (pour la page dédiée d'un contenu HTML).
 * Applique les mêmes contrôles d'accès et le déblocage par niveau.
 */
export async function getCommunityPost(postId: string, viewerId?: string) {
    const post = await prisma.communityPost.findUnique({
        where: { id: postId },
        include: {
            author: {
                select: {
                    id: true,
                    name: true,
                    lastname: true,
                    profile: { select: AUTHOR_PROFILE_SELECT },
                },
            },
            community: { select: { id: true, name: true, slug: true, visibility: true } },
            _count: { select: { likes: true, comments: true } },
        },
    });

    if (!post || post.is_hidden) {
        throw new Error('Post introuvable');
    }

    // Contrôle d'accès : communauté non publique → membre requis
    if (post.community && post.community.visibility !== 'PUBLIC') {
        if (!viewerId) throw new Error('Vous devez être connecté pour voir ce contenu');
        const isMember = await prisma.communityMember.findUnique({
            where: { community_id_user_id: { community_id: post.community_id, user_id: viewerId } },
        });
        if (!isMember) throw new Error('Vous devez être membre pour voir ce contenu');
    }

    let result: any = { ...post, author: withRareBadge(post.author) };

    if (viewerId) {
        const liked = await prisma.communityPostLike.findUnique({
            where: { post_id_user_id: { post_id: postId, user_id: viewerId } },
        });
        result.hasLiked = !!liked;
    }

    const [gated] = await applyLevelGating([result], viewerId, post.community_id);

    // Contenu HTML riche : on récupère le fichier depuis R2 côté serveur (pas de souci CORS)
    // pour le rendre inline (comme les articles news) — scripts/graphiques fonctionnels.
    const meta = gated.metadata as PostMetadata | null;
    // Seuls nos propres fichiers uploadés sont relus : jamais une URL arbitraire (anciens posts
    // compris). Sinon le front retombe sur le lien direct vers le fichier.
    if (meta?.html_url && !meta.locked && isTrustedHtmlUploadUrl(meta.html_url)) {
        try {
            const resp = await fetch(meta.html_url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
            if (resp.ok) {
                const html = await resp.text();
                // Même plafond que l'upload (5 Mo) avec une marge
                if (html.length <= 6 * 1024 * 1024) gated.html_content = html;
            }
        } catch (err) {
            log.warn('Impossible de récupérer le contenu HTML du post:', err);
        }
    }

    return gated;
}

/**
 * Masque vidéo et pièces jointes des posts gated (Récaps) si le viewer n'a pas le niveau requis.
 * Les managers (admin plateforme / owner / admin de la communauté) ne sont jamais bloqués.
 */
async function applyLevelGating<T extends { metadata: any; video_url: string | null; attachments: any; section: CommunitySection | null }>(
    posts: T[],
    viewerId: string | undefined,
    communityId: string
): Promise<T[]> {
    const hasGated = posts.some(
        (p) => p.section && SECTION_CONFIG[p.section]?.levelGated && (p.metadata?.unlock_level ?? 0) > 0
    );
    if (!hasGated) return posts;

    let viewerLevel = 0;
    let isManager = false;

    if (viewerId) {
        const [profile, user, membership] = await Promise.all([
            prisma.userProfile.findUnique({ where: { userId: viewerId }, select: { level: true } }),
            prisma.user.findUnique({ where: { id: viewerId }, select: { role: true } }),
            prisma.communityMember.findUnique({
                where: { community_id_user_id: { community_id: communityId, user_id: viewerId } },
                select: { role: true },
            }),
        ]);
        viewerLevel = profile?.level ?? 0;
        isManager = user?.role === 'admin' || (!!membership && ['OWNER', 'ADMIN'].includes(membership.role));
    }

    return posts.map((post) => {
        const cfg = post.section ? SECTION_CONFIG[post.section] : null;
        const unlockLevel = post.metadata?.unlock_level ?? 0;
        if (!cfg?.levelGated || unlockLevel <= 0 || isManager || viewerLevel >= unlockLevel) {
            return post;
        }
        // Verrouillé : on retire les fichiers, on garde le teaser (titre/contenu)
        return {
            ...post,
            video_url: null,
            attachments: null,
            metadata: { ...(post.metadata ?? {}), html_url: undefined, locked: true, unlock_level: unlockLevel },
        };
    });
}

/**
 * Like a community post
 */
export async function likeCommunityPost(postId: string, userId: string) {
    const post = await prisma.communityPost.findUnique({
        where: { id: postId },
    });

    if (!post) {
        throw new Error('Post not found');
    }

    // Check if member
    const isMember = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: post.community_id,
                user_id: userId,
            },
        },
    });

    if (!isMember) {
        throw new Error('You must be a member to like posts');
    }

    const existing = await prisma.communityPostLike.findUnique({
        where: {
            post_id_user_id: {
                post_id: postId,
                user_id: userId,
            },
        },
    });

    if (existing) {
        throw new Error('Already liked this post');
    }

    const like = await prisma.communityPostLike.create({
        data: {
            post_id: postId,
            user_id: userId,
        },
    });

    await prisma.communityPost.update({
        where: { id: postId },
        data: { likes_count: { increment: 1 } },
    });

    return like;
}

/**
 * Unlike a community post
 */
export async function unlikeCommunityPost(postId: string, userId: string) {
    await prisma.communityPostLike.delete({
        where: {
            post_id_user_id: {
                post_id: postId,
                user_id: userId,
            },
        },
    });

    await prisma.communityPost.update({
        where: { id: postId },
        data: { likes_count: { decrement: 1 } },
    });

    return { success: true };
}

/**
 * Comment on a community post
 */
export async function commentCommunityPost(postId: string, userId: string, content: string, parentId?: string) {
    const post = await prisma.communityPost.findUnique({
        where: { id: postId },
    });

    if (!post) {
        throw new Error('Post not found');
    }

    // Check if member
    const membership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: post.community_id,
                user_id: userId,
            },
        },
    });

    if (!membership) {
        throw new Error('You must be a member to comment');
    }

    if (membership.is_muted) {
        throw new Error('You are muted in this community');
    }

    const comment = await prisma.communityPostComment.create({
        data: {
            post_id: postId,
            author_id: userId,
            content,
            parent_id: parentId,
        },
        include: {
            author: {
                select: {
                    id: true,
                    name: true,
                    lastname: true,
                    profile: { select: AUTHOR_PROFILE_SELECT },
                },
            },
        },
    });

    await prisma.communityPost.update({
        where: { id: postId },
        data: { comments_count: { increment: 1 } },
    });

    return { ...comment, author: withRareBadge(comment.author) };
}

/**
 * Get comments for a community post
 */
export async function getCommunityPostComments(postId: string, page: number = 1, limit: number = 20) {
    const skip = (page - 1) * limit;

    const allComments = await prisma.communityPostComment.findMany({
        where: {
            post_id: postId,
            is_hidden: false,
        },
        orderBy: { created_at: 'desc' },
        include: {
            author: {
                select: {
                    id: true,
                    name: true,
                    lastname: true,
                    profile: { select: AUTHOR_PROFILE_SELECT },
                },
            },
        },
    });

    const topLevelComments = allComments.filter((c) => !c.parent_id);
    const replies = allComments.filter((c) => c.parent_id);

    const commentsWithReplies = topLevelComments.map((comment) => ({
        ...comment,
        author: withRareBadge(comment.author),
        replies: replies
            .filter((r) => r.parent_id === comment.id)
            .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
            .map((r) => ({ ...r, author: withRareBadge(r.author) })),
    }));

    const paginatedComments = commentsWithReplies.slice(skip, skip + limit);
    const total = topLevelComments.length;

    return {
        data: paginatedComments,
        total,
        page,
        totalPages: Math.ceil(total / limit),
    };
}

/**
 * Delete a community post
 */
export async function deleteCommunityPost(postId: string, userId: string, isAdmin: boolean = false) {
    const post = await prisma.communityPost.findUnique({
        where: { id: postId },
    });

    if (!post) {
        throw new Error('Post not found');
    }

    // Platform admins can delete any post
    if (!isAdmin) {
        // Check permissions via community membership
        const membership = await prisma.communityMember.findUnique({
            where: {
                community_id_user_id: {
                    community_id: post.community_id,
                    user_id: userId,
                },
            },
        });

        const canDelete = post.author_id === userId || (membership && ['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role));

        if (!canDelete) {
            throw new Error('You do not have permission to delete this post');
        }
    }

    // Delete comments and likes
    await prisma.communityPostComment.deleteMany({
        where: { post_id: postId },
    });
    await prisma.communityPostLike.deleteMany({
        where: { post_id: postId },
    });
    await prisma.communityPost.delete({
        where: { id: postId },
    });

    // Update post count
    await prisma.community.update({
        where: { id: post.community_id },
        data: { posts_count: { decrement: 1 } },
    });

    return { success: true };
}

/**
 * Get unseen community posts count for a user
 * Counts all approved, non-hidden posts across all communities created after user's last visit
 */
export async function getUnseenCommunityPostsCount(userId: string): Promise<number> {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { last_community_visit: true },
    });

    const lastVisit = user?.last_community_visit;

    // Count all community posts created after last visit (or all if never visited)
    const count = await prisma.communityPost.count({
        where: {
            is_approved: true,
            is_hidden: false,
            ...(lastVisit ? { created_at: { gt: lastVisit } } : {}),
        },
    });

    return count;
}

/**
 * Mark community as visited - updates user's last_community_visit timestamp
 */
export async function markCommunityVisited(userId: string): Promise<void> {
    await prisma.user.update({
        where: { id: userId },
        data: { last_community_visit: new Date() },
    });
}

/**
 * Pin/Unpin a community post
 */
export async function togglePinPost(postId: string, userId: string) {
    const post = await prisma.communityPost.findUnique({
        where: { id: postId },
    });

    if (!post) {
        throw new Error('Post not found');
    }

    const membership = await prisma.communityMember.findUnique({
        where: {
            community_id_user_id: {
                community_id: post.community_id,
                user_id: userId,
            },
        },
    });

    if (!membership || !['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role)) {
        throw new Error('You do not have permission to pin posts');
    }

    const updatedPost = await prisma.communityPost.update({
        where: { id: postId },
        data: { is_pinned: !post.is_pinned },
    });

    return updatedPost;
}

// ============= TASK LISTS =============

/**
 * Toggle un check de tâche pour un utilisateur
 */
export async function toggleTaskCheck(postId: string, userId: string, taskId: string) {
    const post = await prisma.communityPost.findUnique({ where: { id: postId } });
    if (!post || post.type !== 'TASK_LIST') throw new Error('Post introuvable ou type invalide');

    const meta = post.metadata as PostMetadata | null;
    const taskExists = meta?.tasks?.some((t) => t.id === taskId);
    if (!taskExists) throw new Error('Tâche introuvable');

    const existing = await prisma.communityTaskCheck.findUnique({
        where: { post_id_user_id_task_id: { post_id: postId, user_id: userId, task_id: taskId } },
    });

    if (existing) {
        await prisma.communityTaskCheck.delete({ where: { id: existing.id } });
        return { checked: false, taskId };
    }

    await prisma.communityTaskCheck.create({
        data: { post_id: postId, user_id: userId, task_id: taskId },
    });
    return { checked: true, taskId };
}

/**
 * Récupère tous les checks d'un post de tâches (+ check de l'utilisateur courant)
 */
export async function getTaskChecks(postId: string, viewerId?: string) {
    const checks = await prisma.communityTaskCheck.findMany({
        where: { post_id: postId },
        select: { task_id: true, user_id: true, checked_at: true },
    });

    // Agréger par task_id : nombre de membres + si l'user courant a coché
    const byTask: Record<string, { count: number; checkedByMe: boolean }> = {};
    for (const c of checks) {
        if (!byTask[c.task_id]) byTask[c.task_id] = { count: 0, checkedByMe: false };
        byTask[c.task_id].count++;
        if (viewerId && c.user_id === viewerId) byTask[c.task_id].checkedByMe = true;
    }
    return byTask;
}

// ============= SURVEYS =============

/**
 * Soumettre / modifier une réponse à un sondage
 */
export async function submitSurveyResponse(postId: string, userId: string, answer: Record<string, unknown>) {
    const post = await prisma.communityPost.findUnique({
        where: { id: postId },
        include: { community: { select: { id: true } } },
    });
    if (!post || post.type !== 'SURVEY') throw new Error('Post introuvable ou type invalide');

    const isMember = await prisma.communityMember.findUnique({
        where: { community_id_user_id: { community_id: post.community_id, user_id: userId } },
    });
    if (!isMember) throw new Error('Vous devez être membre pour répondre');

    const response = await prisma.communitySurveyResponse.upsert({
        where: { post_id_user_id: { post_id: postId, user_id: userId } },
        create: { post_id: postId, user_id: userId, answer: answer as any },
        update: { answer: answer as any, updated_at: new Date() },
    });
    return response;
}

/**
 * Récupère les réponses d'un sondage
 * - Admin/Owner/Moderator → toutes les réponses toujours
 * - Membres → uniquement si responses_public=true + leur propre réponse
 */
export async function getSurveyResponses(postId: string, viewerId: string) {
    const post = await prisma.communityPost.findUnique({ where: { id: postId } });
    if (!post || post.type !== 'SURVEY') throw new Error('Post introuvable');

    const membership = await prisma.communityMember.findUnique({
        where: { community_id_user_id: { community_id: post.community_id, user_id: viewerId } },
    });

    const isManager = membership && ['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role);
    const meta = post.metadata as PostMetadata | null;
    const isPublic = meta?.survey?.responses_public ?? false;

    if (!isManager && !isPublic) {
        // L'utilisateur ne voit que sa propre réponse
        const own = await prisma.communitySurveyResponse.findUnique({
            where: { post_id_user_id: { post_id: postId, user_id: viewerId } },
            include: { user: { select: { id: true, name: true, lastname: true, profile: { select: { username: true, avatar_url: true } } } } },
        });
        return { responses: own ? [own] : [], total: null, is_public: false };
    }

    const responses = await prisma.communitySurveyResponse.findMany({
        where: { post_id: postId },
        include: {
            user: { select: { id: true, name: true, lastname: true, profile: { select: { username: true, avatar_url: true } } } },
        },
        orderBy: { created_at: 'asc' },
    });

    return { responses, total: responses.length, is_public: isPublic };
}

/**
 * Basculer la visibilité publique des réponses (admin/owner/moderator uniquement)
 */
export async function toggleSurveyResponsesPublic(postId: string, userId: string) {
    const post = await prisma.communityPost.findUnique({ where: { id: postId } });
    if (!post || post.type !== 'SURVEY') throw new Error('Post introuvable');

    const membership = await prisma.communityMember.findUnique({
        where: { community_id_user_id: { community_id: post.community_id, user_id: userId } },
    });
    if (!membership || !['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role)) {
        throw new Error('Permission insuffisante');
    }

    const meta = (post.metadata ?? {}) as PostMetadata;
    const survey = meta.survey;
    if (!survey) throw new Error('Ce post n\'a pas de sondage');

    const newPublic = !survey.responses_public;
    await prisma.communityPost.update({
        where: { id: postId },
        data: { metadata: { ...meta, survey: { ...survey, responses_public: newPublic } } as any },
    });
    return { responses_public: newPublic };
}

// ============= INVITE LINKS =============

/**
 * Get or create an invite token for a community (owner/admin only)
 */
export async function getOrCreateInviteToken(communityId: string, userId: string) {
    const community = await prisma.community.findUnique({
        where: { id: communityId },
    });

    if (!community || !community.is_active) {
        throw new Error('Community not found');
    }

    const membership = await prisma.communityMember.findUnique({
        where: { community_id_user_id: { community_id: communityId, user_id: userId } },
    });

    if (!membership || !['OWNER', 'ADMIN'].includes(membership.role)) {
        throw new Error('Only owners and admins can generate invite links');
    }

    if (community.invite_token) {
        return { invite_token: community.invite_token, community_name: community.name };
    }

    const token = randomUUID();
    await prisma.community.update({
        where: { id: communityId },
        data: { invite_token: token },
    });

    return { invite_token: token, community_name: community.name };
}

/**
 * Regenerate the invite token (invalidates old links)
 */
export async function regenerateInviteToken(communityId: string, userId: string) {
    const community = await prisma.community.findUnique({ where: { id: communityId } });

    if (!community || !community.is_active) {
        throw new Error('Community not found');
    }

    const membership = await prisma.communityMember.findUnique({
        where: { community_id_user_id: { community_id: communityId, user_id: userId } },
    });

    if (!membership || !['OWNER', 'ADMIN'].includes(membership.role)) {
        throw new Error('Only owners and admins can regenerate invite links');
    }

    const token = randomUUID();
    await prisma.community.update({ where: { id: communityId }, data: { invite_token: token } });

    return { invite_token: token, community_name: community.name };
}

/**
 * Join a community via invite token
 */
export async function joinByInviteToken(token: string, userId: string) {
    const community = await prisma.community.findUnique({
        where: { invite_token: token },
        select: {
            id: true, name: true, slug: true, description: true,
            avatar_url: true, visibility: true, members_count: true,
            is_active: true, invite_token: true, creator_id: true,
            settings: true,
        },
    });

    if (!community || !community.is_active) {
        throw new Error('Lien d\'invitation invalide ou expiré');
    }

    const existingMember = await prisma.communityMember.findUnique({
        where: { community_id_user_id: { community_id: community.id, user_id: userId } },
    });

    if (existingMember) {
        return { status: 'already_member', community };
    }

    // Direct join regardless of visibility (invite link overrides)
    await prisma.$transaction([
        prisma.communityMember.create({
            data: { community_id: community.id, user_id: userId, role: 'MEMBER' },
        }),
        prisma.community.update({
            where: { id: community.id },
            data: { members_count: { increment: 1 } },
        }),
    ]);

    // Notify community owner
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, lastname: true },
    });

    if (user) {
        notificationService
            .createNotification({
                userId: community.creator_id,
                type: 'JOIN_REQUEST',
                title: 'Nouveau membre',
                message: `${user.name} ${user.lastname} a rejoint ${community.name} via un lien d'invitation`,
                actorId: userId,
                metadata: { communityId: community.id, communityName: community.name },
            })
            .catch(() => {});
    }

    return { status: 'joined', community };
}

/**
 * Preview community info from an invite token (no auth required)
 */
export async function getCommunityByInviteToken(token: string) {
    const community = await prisma.community.findUnique({
        where: { invite_token: token },
        select: {
            id: true, name: true, slug: true, description: true,
            avatar_url: true, visibility: true, members_count: true, is_active: true,
            creator: {
                select: {
                    id: true, name: true, lastname: true,
                    profile: { select: { username: true, avatar_url: true } },
                },
            },
        },
    });

    if (!community || !community.is_active) {
        throw new Error('Lien d\'invitation invalide ou expiré');
    }

    return community;
}
