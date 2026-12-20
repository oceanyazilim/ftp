-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "citext";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "LabelStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ArtistType" AS ENUM ('PERSON', 'GROUP', 'ORCHESTRA', 'CHOIR', 'OTHER');

-- CreateEnum
CREATE TYPE "PlatformKind" AS ENUM ('SPOTIFY', 'APPLE_MUSIC', 'YOUTUBE', 'DEEZER', 'TIKTOK', 'META', 'SOUNDCLOUD', 'YANDEX_MUSIC', 'VK_MUSIC', 'OTHER');

-- CreateEnum
CREATE TYPE "ReleaseType" AS ENUM ('SINGLE', 'EP', 'ALBUM');

-- CreateEnum
CREATE TYPE "ReleaseStatus" AS ENUM ('DRAFT', 'VALIDATING', 'VALIDATION_FAILED', 'READY', 'ACTION_REQUIRED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('NOT_PREPARED', 'PREPARING', 'PREPARED', 'QUEUED', 'UPLOADING', 'INTERRUPTED', 'FAILED', 'UPLOADED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AckStatus" AS ENUM ('NOT_APPLICABLE', 'PENDING', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ExplicitContent" AS ENUM ('NOT_EXPLICIT', 'EXPLICIT', 'CLEAN');

-- CreateEnum
CREATE TYPE "ReleaseArtistRole" AS ENUM ('PRIMARY', 'FEATURING');

-- CreateEnum
CREATE TYPE "TrackArtistRole" AS ENUM ('PRIMARY', 'FEATURING', 'REMIXER');

-- CreateEnum
CREATE TYPE "ContributorRole" AS ENUM ('COMPOSER', 'LYRICIST', 'PRODUCER', 'ARRANGER', 'PERFORMER', 'PUBLISHER', 'MIXING_ENGINEER', 'MASTERING_ENGINEER');

-- CreateEnum
CREATE TYPE "AssetKind" AS ENUM ('ARTWORK_ORIGINAL', 'ARTWORK_DERIVED', 'AUDIO_ORIGINAL', 'AUDIO_DERIVED', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('UPLOADED', 'INSPECTING', 'VALID', 'INVALID');

-- CreateEnum
CREATE TYPE "UploadStatus" AS ENUM ('OPEN', 'COMPLETED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "RestrictionKind" AS ENUM ('STORE_EXCLUDE', 'STORE_INCLUDE_ONLY', 'OTHER');

-- CreateEnum
CREATE TYPE "PartnerStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ConnectionEnvironment" AS ENUM ('PRODUCTION', 'TEST');

-- CreateEnum
CREATE TYPE "SftpAuthMethod" AS ENUM ('KEY', 'PASSWORD', 'KEY_PASSWORD');

-- CreateEnum
CREATE TYPE "RuleStatus" AS ENUM ('UNCONFIRMED', 'TEST_ONLY', 'PARTNER_CONFIRMED', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "RuleSource" AS ENUM ('MANUAL', 'PARTNER_MESSAGE', 'USER_CONFIRMATION', 'LEGACY_IMPORT', 'SYSTEM_DEFAULT');

-- CreateEnum
CREATE TYPE "DeliveryMode" AS ENUM ('PRODUCTION', 'TEST');

-- CreateEnum
CREATE TYPE "DeliveryItemKind" AS ENUM ('AUDIO', 'ARTWORK', 'EXCEL', 'MARKER');

-- CreateEnum
CREATE TYPE "DeliveryItemStatus" AS ENUM ('PENDING', 'PARTIAL', 'DONE', 'SKIPPED');

-- CreateEnum
CREATE TYPE "RemoteVerification" AS ENUM ('NONE', 'SIZE');

-- CreateEnum
CREATE TYPE "ImportKind" AS ENUM ('BULK_RELEASE', 'ANALYTICS', 'FINANCE', 'RIGHTS', 'LEGACY_MIGRATION');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('UPLOADED', 'PARSING', 'PREVIEW', 'IMPORTING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ImportRowStatus" AS ENUM ('VALID', 'INVALID', 'IMPORTED', 'SKIPPED', 'FAILED');

-- CreateEnum
CREATE TYPE "ReportKind" AS ENUM ('IMPORTED', 'GENERATED');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "StatementStatus" AS ENUM ('DRAFT', 'FINALIZED');

-- CreateEnum
CREATE TYPE "SplitLevel" AS ENUM ('LABEL', 'RELEASE', 'TRACK', 'CONTRACT');

-- CreateEnum
CREATE TYPE "SplitStatus" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "RecipientType" AS ENUM ('LABEL', 'ARTIST', 'CONTRIBUTOR', 'OTHER');

-- CreateEnum
CREATE TYPE "RightsPlatform" AS ENUM ('SPOTIFY', 'YOUTUBE', 'APPLE_MUSIC', 'DEEZER', 'TIKTOK', 'META', 'OTHER');

-- CreateEnum
CREATE TYPE "RightsCategory" AS ENUM ('SOUND_RECORDING_CLAIM', 'COMPOSITION_CLAIM', 'AUDIO_FINGERPRINT_MATCH', 'ARTWORK_COPYRIGHT', 'UNAUTHORIZED_DISTRIBUTION', 'OWNERSHIP_CONFLICT', 'CONTENT_ID_CONFLICT', 'TAKEDOWN_REQUEST', 'OTHER');

-- CreateEnum
CREATE TYPE "RightsStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESPONDED', 'ESCALATED', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "RightsAction" AS ENUM ('REVIEW', 'DISPUTE', 'RELEASE_CLAIM', 'ACCEPT_CLAIM', 'PROVIDE_EVIDENCE', 'NONE');

-- CreateEnum
CREATE TYPE "RightsEventType" AS ENUM ('NOTE', 'CORRESPONDENCE_IN', 'CORRESPONDENCE_OUT', 'STATUS_CHANGE', 'ASSIGNMENT', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('PLANNED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PromoAssetKind" AS ENUM ('IMAGE', 'VIDEO', 'DOCUMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('CONTRACT', 'LICENSE', 'LABEL_COPY', 'RIGHTS_EVIDENCE', 'INVOICE', 'OTHER');

-- CreateEnum
CREATE TYPE "AuditResult" AS ENUM ('SUCCESS', 'FAILURE', 'DENIED');

-- CreateEnum
CREATE TYPE "CodeType" AS ENUM ('UPC', 'ISRC');

-- CreateEnum
CREATE TYPE "CodeStatus" AS ENUM ('AVAILABLE', 'ALLOCATED', 'RETIRED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "passwordHash" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'INVITED',
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "passwordChangedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "sessionToken" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "ipHash" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "organizationId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "labelId" UUID,
    "tokenHash" TEXT NOT NULL,
    "invitedById" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" BIGSERIAL NOT NULL,
    "emailHash" TEXT NOT NULL,
    "ipHash" TEXT,
    "success" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
    "storageQuotaBytes" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT true,
    "isGlobal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "organizationId" UUID,
    "labelId" UUID,
    "artistId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_preferences" (
    "userId" UUID NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "tableDensity" TEXT NOT NULL DEFAULT 'standard',
    "sidebarCollapsed" BOOLEAN NOT NULL DEFAULT false,
    "activeOrganizationId" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_preferences_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "labels" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "displayName" TEXT,
    "logoKey" TEXT,
    "defaultCopyrightLine" TEXT,
    "defaultPhonographicLine" TEXT,
    "defaultGenre" TEXT,
    "defaultTerritories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "defaultPartnerId" UUID,
    "contactName" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "status" "LabelStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "labels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artists" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "displayName" TEXT NOT NULL,
    "legalName" TEXT,
    "artistType" "ArtistType" NOT NULL DEFAULT 'PERSON',
    "country" CHAR(2),
    "imageKey" TEXT,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "artists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artist_platform_profiles" (
    "id" UUID NOT NULL,
    "artistId" UUID NOT NULL,
    "platform" "PlatformKind" NOT NULL,
    "identifier" TEXT NOT NULL,
    "url" TEXT,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "artist_platform_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contributors" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "legalName" TEXT,
    "ipi" TEXT,
    "isni" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "contributors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "genres" (
    "name" TEXT NOT NULL,
    "parent" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'zvonko-digital',

    CONSTRAINT "genres_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "languages" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "languages_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "territories" (
    "code" VARCHAR(2) NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "territories_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "releases" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "labelId" UUID,
    "partnerId" UUID,
    "releaseType" "ReleaseType" NOT NULL DEFAULT 'SINGLE',
    "title" TEXT NOT NULL DEFAULT '',
    "titleVersion" TEXT NOT NULL DEFAULT '',
    "titleLanguage" TEXT NOT NULL DEFAULT '',
    "upc" TEXT,
    "catalogNumber" TEXT NOT NULL DEFAULT '',
    "copyrightYear" INTEGER,
    "copyrightLine" TEXT NOT NULL DEFAULT '',
    "phonographicYear" INTEGER,
    "phonographicLine" TEXT NOT NULL DEFAULT '',
    "productionYear" INTEGER,
    "primaryGenre" TEXT NOT NULL DEFAULT '',
    "secondaryGenre" TEXT NOT NULL DEFAULT '',
    "releaseLanguage" TEXT NOT NULL DEFAULT '',
    "explicit" "ExplicitContent" NOT NULL DEFAULT 'NOT_EXPLICIT',
    "originalReleaseDate" DATE,
    "digitalReleaseDate" DATE,
    "releaseTime" TEXT NOT NULL DEFAULT '',
    "releaseTimezone" TEXT NOT NULL DEFAULT '',
    "preOrderDate" DATE,
    "previouslyReleased" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT NOT NULL DEFAULT '',
    "status" "ReleaseStatus" NOT NULL DEFAULT 'DRAFT',
    "deliveryStatus" "DeliveryStatus" NOT NULL DEFAULT 'NOT_PREPARED',
    "ackStatus" "AckStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "lastDeliveryId" UUID,
    "hasBeenDelivered" BOOLEAN NOT NULL DEFAULT false,
    "validationErrors" INTEGER,
    "validationWarnings" INTEGER,
    "lastValidatedAt" TIMESTAMP(3),
    "missingArtwork" BOOLEAN NOT NULL DEFAULT true,
    "missingAudio" BOOLEAN NOT NULL DEFAULT true,
    "missingMetadata" BOOLEAN NOT NULL DEFAULT true,
    "searchText" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "releases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_artists" (
    "id" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "artistId" UUID NOT NULL,
    "role" "ReleaseArtistRole" NOT NULL DEFAULT 'PRIMARY',
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "release_artists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracks" (
    "id" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "discNumber" INTEGER NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "titleVersion" TEXT NOT NULL DEFAULT '',
    "titleLanguage" TEXT NOT NULL DEFAULT '',
    "isrc" TEXT,
    "genre" TEXT NOT NULL DEFAULT '',
    "language" TEXT NOT NULL DEFAULT '',
    "instrumental" BOOLEAN NOT NULL DEFAULT false,
    "explicit" "ExplicitContent" NOT NULL DEFAULT 'NOT_EXPLICIT',
    "durationMs" INTEGER,
    "sampleRate" INTEGER,
    "bitDepth" INTEGER,
    "channelCount" INTEGER,
    "copyrightLine" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tracks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "track_artists" (
    "id" UUID NOT NULL,
    "trackId" UUID NOT NULL,
    "artistId" UUID NOT NULL,
    "role" "TrackArtistRole" NOT NULL DEFAULT 'PRIMARY',
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "track_artists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "track_contributors" (
    "id" UUID NOT NULL,
    "trackId" UUID NOT NULL,
    "contributorId" UUID NOT NULL,
    "role" "ContributorRole" NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "sharePercent" DECIMAL(9,6),

    CONSTRAINT "track_contributors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_assets" (
    "id" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "AssetKind" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'UPLOADED',
    "storageKey" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" TEXT,
    "format" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "inspection" JSONB,
    "problems" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "derivedFromId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "release_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "track_assets" (
    "id" UUID NOT NULL,
    "trackId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "AssetKind" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'UPLOADED',
    "storageKey" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" TEXT,
    "container" TEXT,
    "codec" TEXT,
    "formatTag" INTEGER,
    "sampleRate" INTEGER,
    "bitDepth" INTEGER,
    "channels" INTEGER,
    "durationMs" INTEGER,
    "inspection" JSONB,
    "problems" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "track_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upload_sessions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "targetId" UUID NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "expectedSize" BIGINT NOT NULL,
    "receivedBytes" BIGINT NOT NULL DEFAULT 0,
    "stagingKey" TEXT NOT NULL,
    "status" "UploadStatus" NOT NULL DEFAULT 'OPEN',
    "resultAssetId" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "upload_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_territories" (
    "releaseId" UUID NOT NULL,
    "territoryCode" VARCHAR(2) NOT NULL,

    CONSTRAINT "release_territories_pkey" PRIMARY KEY ("releaseId","territoryCode")
);

-- CreateTable
CREATE TABLE "release_distribution_rules" (
    "id" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "kind" "RestrictionKind" NOT NULL,
    "value" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "release_distribution_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identifier_codes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "type" "CodeType" NOT NULL,
    "code" TEXT NOT NULL,
    "status" "CodeStatus" NOT NULL DEFAULT 'AVAILABLE',
    "source" TEXT NOT NULL,
    "allocatedTo" UUID,
    "allocatedAt" TIMESTAMP(3),
    "allocatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "identifier_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "distribution_partners" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "adapterKey" TEXT NOT NULL,
    "status" "PartnerStatus" NOT NULL DEFAULT 'ACTIVE',
    "description" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "distribution_partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_connections" (
    "id" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "environment" "ConnectionEnvironment" NOT NULL DEFAULT 'PRODUCTION',
    "host" TEXT NOT NULL,
    "port" INTEGER,
    "username" TEXT NOT NULL,
    "remoteRoot" TEXT NOT NULL,
    "authMethod" "SftpAuthMethod",
    "encPassword" TEXT,
    "encPrivateKey" TEXT,
    "encPassphrase" TEXT,
    "privateKeyAlgorithm" TEXT,
    "hostKeyAlgorithm" TEXT,
    "hostKeyFingerprint" TEXT,
    "hostKeyVerifiedAt" TIMESTAMP(3),
    "hostKeyVerifiedById" UUID,
    "observedKeyAlgorithm" TEXT,
    "observedKeyFingerprint" TEXT,
    "observedAt" TIMESTAMP(3),
    "connectTimeoutSec" INTEGER NOT NULL DEFAULT 30,
    "uploadTimeoutSec" INTEGER NOT NULL DEFAULT 600,
    "maxRetries" INTEGER NOT NULL DEFAULT 3,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastTestAt" TIMESTAMP(3),
    "lastTestResult" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "partner_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_rules" (
    "id" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "currentVersionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "partner_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_rule_versions" (
    "id" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "value" TEXT,
    "status" "RuleStatus" NOT NULL,
    "source" "RuleSource" NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "validation_runs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "partnerKey" TEXT,
    "releaseVersion" INTEGER NOT NULL,
    "ruleFingerprint" TEXT,
    "trigger" TEXT NOT NULL,
    "errorCount" INTEGER NOT NULL,
    "warningCount" INTEGER NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "validation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "validation_issues" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "severity" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "trackId" UUID,
    "trackPosition" INTEGER,
    "message" TEXT NOT NULL,
    "source" TEXT NOT NULL,

    CONSTRAINT "validation_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deliveries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "connectionId" UUID,
    "mode" "DeliveryMode" NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PREPARING',
    "ackStatus" "AckStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "releaseVersion" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "ruleFingerprint" TEXT NOT NULL,
    "ruleVersions" JSONB NOT NULL,
    "templateVersion" TEXT,
    "plan" JSONB,
    "manifest" JSONB,
    "manifestSha256" TEXT,
    "excelVerification" JSONB,
    "totalBytes" BIGINT NOT NULL DEFAULT 0,
    "remoteDir" TEXT NOT NULL DEFAULT '',
    "targetSummary" TEXT NOT NULL DEFAULT '',
    "excelFilename" TEXT NOT NULL DEFAULT '',
    "isRedelivery" BOOLEAN NOT NULL DEFAULT false,
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "staleReason" TEXT,
    "idempotencyKey" TEXT,
    "jobId" TEXT,
    "workerLockId" TEXT,
    "workerLockedAt" TIMESTAMP(3),
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorSummary" TEXT,
    "preparedAt" TIMESTAMP(3),
    "preparedById" UUID,
    "sendRequestedAt" TIMESTAMP(3),
    "sendRequestedById" UUID,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_items" (
    "id" UUID NOT NULL,
    "deliveryId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" "DeliveryItemKind" NOT NULL,
    "trackId" UUID,
    "sourceName" TEXT NOT NULL,
    "deliveryName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "remotePath" TEXT NOT NULL,
    "upload" BOOLEAN NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytesSent" BIGINT NOT NULL DEFAULT 0,
    "status" "DeliveryItemStatus" NOT NULL DEFAULT 'PENDING',
    "verification" "RemoteVerification" NOT NULL DEFAULT 'NONE',
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "delivery_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_attempts" (
    "id" UUID NOT NULL,
    "deliveryId" UUID NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "workerId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "result" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "hostKeyFingerprint" TEXT,
    "bytesTransferred" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "delivery_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_checkpoints" (
    "id" BIGSERIAL NOT NULL,
    "deliveryItemId" UUID NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "offset" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_checkpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_events" (
    "id" BIGSERIAL NOT NULL,
    "deliveryId" UUID NOT NULL,
    "level" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_acknowledgements" (
    "id" UUID NOT NULL,
    "deliveryId" UUID NOT NULL,
    "status" "AckStatus" NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'manual',
    "reference" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "receivedAt" TIMESTAMP(3),
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_acknowledgements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "ImportKind" NOT NULL,
    "status" "ImportStatus" NOT NULL DEFAULT 'UPLOADED',
    "sourceFilename" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "headers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "columnMapping" JSONB,
    "options" JSONB,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "validCount" INTEGER NOT NULL DEFAULT 0,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_job_rows" (
    "id" BIGSERIAL NOT NULL,
    "jobId" UUID NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "status" "ImportRowStatus" NOT NULL,
    "data" JSONB NOT NULL,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "createdEntityId" UUID,

    CONSTRAINT "import_job_rows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_imports" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "importJobId" UUID,
    "source" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "scope" TEXT NOT NULL DEFAULT '',
    "fileSha256" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_daily_records" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" UUID NOT NULL,
    "importId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "store" TEXT NOT NULL,
    "territory" VARCHAR(2) NOT NULL,
    "isrc" TEXT NOT NULL DEFAULT '',
    "upc" TEXT NOT NULL DEFAULT '',
    "releaseId" UUID,
    "trackId" UUID,
    "labelId" UUID,
    "artistName" TEXT NOT NULL DEFAULT '',
    "releaseTitle" TEXT NOT NULL DEFAULT '',
    "trackTitle" TEXT NOT NULL DEFAULT '',
    "streams" BIGINT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analytics_daily_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_reports" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "ReportKind" NOT NULL,
    "reportType" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "statementPeriod" TEXT,
    "currency" CHAR(3),
    "totalNet" DECIMAL(20,8),
    "source" TEXT NOT NULL,
    "originalKey" TEXT,
    "generatedKey" TEXT,
    "fileSha256" TEXT,
    "params" JSONB,
    "status" "ReportStatus" NOT NULL DEFAULT 'PROCESSING',
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "financial_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_report_rows" (
    "id" BIGSERIAL NOT NULL,
    "reportId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "reportingPeriod" DATE NOT NULL,
    "statementPeriod" TEXT NOT NULL DEFAULT '',
    "store" TEXT NOT NULL DEFAULT '',
    "territory" TEXT NOT NULL DEFAULT '',
    "labelName" TEXT NOT NULL DEFAULT '',
    "labelId" UUID,
    "artistName" TEXT NOT NULL DEFAULT '',
    "releaseTitle" TEXT NOT NULL DEFAULT '',
    "trackTitle" TEXT NOT NULL DEFAULT '',
    "upc" TEXT NOT NULL DEFAULT '',
    "isrc" TEXT NOT NULL DEFAULT '',
    "releaseId" UUID,
    "trackId" UUID,
    "units" BIGINT NOT NULL DEFAULT 0,
    "revenueType" TEXT NOT NULL DEFAULT '',
    "grossRoyalty" DECIMAL(20,8) NOT NULL,
    "deductions" DECIMAL(20,8) NOT NULL DEFAULT 0,
    "netRoyalty" DECIMAL(20,8) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "sourceReport" TEXT NOT NULL DEFAULT '',
    "importDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_report_rows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "royalty_statements" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "recipientType" "RecipientType" NOT NULL,
    "recipientName" TEXT NOT NULL,
    "artistId" UUID,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "grossAmount" DECIMAL(20,8) NOT NULL,
    "netAmount" DECIMAL(20,8) NOT NULL,
    "status" "StatementStatus" NOT NULL DEFAULT 'DRAFT',
    "detail" JSONB NOT NULL,
    "finalizedAt" TIMESTAMP(3),
    "finalizedById" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "royalty_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "royalty_splits" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "level" "SplitLevel" NOT NULL,
    "labelId" UUID,
    "releaseId" UUID,
    "trackId" UUID,
    "contractReference" TEXT NOT NULL DEFAULT '',
    "revenueScope" TEXT NOT NULL DEFAULT 'ALL',
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "status" "SplitStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "previousRevisionId" UUID,
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "royalty_splits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "royalty_split_members" (
    "id" UUID NOT NULL,
    "splitId" UUID NOT NULL,
    "recipientType" "RecipientType" NOT NULL,
    "recipientName" TEXT NOT NULL,
    "artistId" UUID,
    "contributorId" UUID,
    "percentage" DECIMAL(9,6) NOT NULL,

    CONSTRAINT "royalty_split_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rights_cases" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "caseNumber" TEXT NOT NULL,
    "externalClaimId" TEXT NOT NULL DEFAULT '',
    "claimant" TEXT NOT NULL DEFAULT '',
    "platform" "RightsPlatform" NOT NULL,
    "category" "RightsCategory" NOT NULL,
    "action" "RightsAction" NOT NULL DEFAULT 'REVIEW',
    "labelId" UUID,
    "artistId" UUID,
    "releaseId" UUID,
    "upc" TEXT NOT NULL DEFAULT '',
    "isrc" TEXT NOT NULL DEFAULT '',
    "territories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "receivedDate" DATE NOT NULL,
    "responseDeadline" DATE,
    "status" "RightsStatus" NOT NULL DEFAULT 'OPEN',
    "assignedToId" UUID,
    "notes" TEXT NOT NULL DEFAULT '',
    "resolution" TEXT NOT NULL DEFAULT '',
    "resolvedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rights_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rights_case_events" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "type" "RightsEventType" NOT NULL,
    "body" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rights_case_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rights_case_documents" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rights_case_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_documents" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "category" "DocumentCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "labelId" UUID,
    "artistId" UUID,
    "releaseId" UUID,
    "effectiveDate" DATE,
    "expiryDate" DATE,
    "storageKey" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "uploadedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "legal_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotional_campaigns" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "releaseId" UUID,
    "title" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "startDate" DATE,
    "endDate" DATE,
    "budget" DECIMAL(20,2),
    "currency" CHAR(3),
    "creativeNotes" TEXT NOT NULL DEFAULT '',
    "externalLinks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "CampaignStatus" NOT NULL DEFAULT 'PLANNED',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotional_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotional_assets" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "campaignId" UUID,
    "releaseId" UUID,
    "kind" "PromoAssetKind" NOT NULL,
    "title" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotional_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "organizationId" UUID,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "link" TEXT,
    "dedupeKey" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "eventId" UUID NOT NULL,
    "organizationId" UUID,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sanitizedBefore" JSONB,
    "sanitizedAfter" JSONB,
    "requestId" TEXT,
    "result" "AuditResult" NOT NULL DEFAULT 'SUCCESS',
    "ipHash" TEXT,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" UUID,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_provider_providerAccountId_key" ON "accounts"("provider", "providerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_sessionToken_key" ON "sessions"("sessionToken");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_tokenHash_key" ON "invitations"("tokenHash");

-- CreateIndex
CREATE INDEX "invitations_organizationId_idx" ON "invitations"("organizationId");

-- CreateIndex
CREATE INDEX "login_attempts_emailHash_createdAt_idx" ON "login_attempts"("emailHash", "createdAt");

-- CreateIndex
CREATE INDEX "login_attempts_ipHash_createdAt_idx" ON "login_attempts"("ipHash", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_accountNumber_key" ON "organizations"("accountNumber");

-- CreateIndex
CREATE INDEX "organization_members_userId_idx" ON "organization_members"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "organization_members_organizationId_userId_key" ON "organization_members"("organizationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "roles_key_key" ON "roles"("key");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_key_key" ON "permissions"("key");

-- CreateIndex
CREATE INDEX "user_roles_organizationId_idx" ON "user_roles"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_userId_roleId_organizationId_labelId_artistId_key" ON "user_roles"("userId", "roleId", "organizationId", "labelId", "artistId");

-- CreateIndex
CREATE INDEX "labels_organizationId_status_idx" ON "labels"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "labels_organizationId_name_key" ON "labels"("organizationId", "name");

-- CreateIndex
CREATE INDEX "artists_organizationId_displayName_idx" ON "artists"("organizationId", "displayName");

-- CreateIndex
CREATE INDEX "artist_platform_profiles_platform_identifier_idx" ON "artist_platform_profiles"("platform", "identifier");

-- CreateIndex
CREATE UNIQUE INDEX "artist_platform_profiles_artistId_platform_identifier_key" ON "artist_platform_profiles"("artistId", "platform", "identifier");

-- CreateIndex
CREATE INDEX "contributors_organizationId_name_idx" ON "contributors"("organizationId", "name");

-- CreateIndex
CREATE INDEX "releases_organizationId_status_updatedAt_idx" ON "releases"("organizationId", "status", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "releases_organizationId_deliveryStatus_idx" ON "releases"("organizationId", "deliveryStatus");

-- CreateIndex
CREATE INDEX "releases_organizationId_labelId_idx" ON "releases"("organizationId", "labelId");

-- CreateIndex
CREATE INDEX "releases_organizationId_digitalReleaseDate_idx" ON "releases"("organizationId", "digitalReleaseDate");

-- CreateIndex
CREATE INDEX "releases_organizationId_upc_idx" ON "releases"("organizationId", "upc");

-- CreateIndex
CREATE INDEX "releases_organizationId_catalogNumber_idx" ON "releases"("organizationId", "catalogNumber");

-- CreateIndex
CREATE INDEX "releases_organizationId_createdAt_idx" ON "releases"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "release_artists_artistId_idx" ON "release_artists"("artistId");

-- CreateIndex
CREATE UNIQUE INDEX "release_artists_releaseId_artistId_role_key" ON "release_artists"("releaseId", "artistId", "role");

-- CreateIndex
CREATE INDEX "tracks_releaseId_discNumber_position_idx" ON "tracks"("releaseId", "discNumber", "position");

-- CreateIndex
CREATE INDEX "tracks_organizationId_isrc_idx" ON "tracks"("organizationId", "isrc");

-- CreateIndex
CREATE INDEX "track_artists_artistId_idx" ON "track_artists"("artistId");

-- CreateIndex
CREATE UNIQUE INDEX "track_artists_trackId_artistId_role_key" ON "track_artists"("trackId", "artistId", "role");

-- CreateIndex
CREATE INDEX "track_contributors_contributorId_idx" ON "track_contributors"("contributorId");

-- CreateIndex
CREATE UNIQUE INDEX "track_contributors_trackId_contributorId_role_key" ON "track_contributors"("trackId", "contributorId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "release_assets_storageKey_key" ON "release_assets"("storageKey");

-- CreateIndex
CREATE INDEX "release_assets_releaseId_kind_isCurrent_idx" ON "release_assets"("releaseId", "kind", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "track_assets_storageKey_key" ON "track_assets"("storageKey");

-- CreateIndex
CREATE INDEX "track_assets_trackId_kind_isCurrent_idx" ON "track_assets"("trackId", "kind", "isCurrent");

-- CreateIndex
CREATE INDEX "upload_sessions_organizationId_status_idx" ON "upload_sessions"("organizationId", "status");

-- CreateIndex
CREATE INDEX "upload_sessions_expiresAt_idx" ON "upload_sessions"("expiresAt");

-- CreateIndex
CREATE INDEX "release_territories_territoryCode_idx" ON "release_territories"("territoryCode");

-- CreateIndex
CREATE UNIQUE INDEX "release_distribution_rules_releaseId_kind_value_key" ON "release_distribution_rules"("releaseId", "kind", "value");

-- CreateIndex
CREATE INDEX "identifier_codes_organizationId_type_status_idx" ON "identifier_codes"("organizationId", "type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "identifier_codes_organizationId_type_code_key" ON "identifier_codes"("organizationId", "type", "code");

-- CreateIndex
CREATE UNIQUE INDEX "distribution_partners_key_key" ON "distribution_partners"("key");

-- CreateIndex
CREATE INDEX "partner_connections_partnerId_idx" ON "partner_connections"("partnerId");

-- CreateIndex
CREATE UNIQUE INDEX "partner_rules_currentVersionId_key" ON "partner_rules"("currentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "partner_rules_partnerId_key_key" ON "partner_rules"("partnerId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "partner_rule_versions_ruleId_version_key" ON "partner_rule_versions"("ruleId", "version");

-- CreateIndex
CREATE INDEX "validation_runs_releaseId_createdAt_idx" ON "validation_runs"("releaseId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "validation_issues_runId_idx" ON "validation_issues"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_idempotencyKey_key" ON "deliveries"("idempotencyKey");

-- CreateIndex
CREATE INDEX "deliveries_organizationId_status_createdAt_idx" ON "deliveries"("organizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "deliveries_releaseId_createdAt_idx" ON "deliveries"("releaseId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "deliveries_partnerId_status_idx" ON "deliveries"("partnerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_items_deliveryId_seq_key" ON "delivery_items"("deliveryId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_attempts_deliveryId_attemptNo_key" ON "delivery_attempts"("deliveryId", "attemptNo");

-- CreateIndex
CREATE INDEX "delivery_checkpoints_deliveryItemId_offset_idx" ON "delivery_checkpoints"("deliveryItemId", "offset");

-- CreateIndex
CREATE INDEX "delivery_events_deliveryId_id_idx" ON "delivery_events"("deliveryId", "id");

-- CreateIndex
CREATE INDEX "partner_acknowledgements_deliveryId_idx" ON "partner_acknowledgements"("deliveryId");

-- CreateIndex
CREATE INDEX "import_jobs_organizationId_kind_createdAt_idx" ON "import_jobs"("organizationId", "kind", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "import_job_rows_jobId_rowNumber_idx" ON "import_job_rows"("jobId", "rowNumber");

-- CreateIndex
CREATE UNIQUE INDEX "analytics_imports_organizationId_fileSha256_key" ON "analytics_imports"("organizationId", "fileSha256");

-- CreateIndex
CREATE INDEX "analytics_daily_records_organizationId_date_idx" ON "analytics_daily_records"("organizationId", "date");

-- CreateIndex
CREATE INDEX "analytics_daily_records_organizationId_releaseId_date_idx" ON "analytics_daily_records"("organizationId", "releaseId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "analytics_daily_records_organizationId_source_date_store_te_key" ON "analytics_daily_records"("organizationId", "source", "date", "store", "territory", "isrc", "upc");

-- CreateIndex
CREATE INDEX "financial_reports_organizationId_periodStart_idx" ON "financial_reports"("organizationId", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "financial_reports_organizationId_fileSha256_key" ON "financial_reports"("organizationId", "fileSha256");

-- CreateIndex
CREATE INDEX "financial_report_rows_organizationId_reportingPeriod_idx" ON "financial_report_rows"("organizationId", "reportingPeriod");

-- CreateIndex
CREATE INDEX "financial_report_rows_organizationId_isrc_idx" ON "financial_report_rows"("organizationId", "isrc");

-- CreateIndex
CREATE INDEX "financial_report_rows_organizationId_upc_idx" ON "financial_report_rows"("organizationId", "upc");

-- CreateIndex
CREATE INDEX "royalty_statements_organizationId_periodStart_idx" ON "royalty_statements"("organizationId", "periodStart");

-- CreateIndex
CREATE INDEX "royalty_splits_organizationId_level_status_idx" ON "royalty_splits"("organizationId", "level", "status");

-- CreateIndex
CREATE INDEX "royalty_split_members_splitId_idx" ON "royalty_split_members"("splitId");

-- CreateIndex
CREATE INDEX "rights_cases_organizationId_status_responseDeadline_idx" ON "rights_cases"("organizationId", "status", "responseDeadline");

-- CreateIndex
CREATE UNIQUE INDEX "rights_cases_organizationId_caseNumber_key" ON "rights_cases"("organizationId", "caseNumber");

-- CreateIndex
CREATE INDEX "rights_case_events_caseId_createdAt_idx" ON "rights_case_events"("caseId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "rights_case_documents_storageKey_key" ON "rights_case_documents"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "legal_documents_storageKey_key" ON "legal_documents"("storageKey");

-- CreateIndex
CREATE INDEX "legal_documents_organizationId_category_idx" ON "legal_documents"("organizationId", "category");

-- CreateIndex
CREATE INDEX "promotional_campaigns_organizationId_status_idx" ON "promotional_campaigns"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "promotional_assets_storageKey_key" ON "promotional_assets"("storageKey");

-- CreateIndex
CREATE INDEX "promotional_assets_organizationId_createdAt_idx" ON "promotional_assets"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "notifications_userId_readAt_createdAt_idx" ON "notifications"("userId", "readAt", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_dedupeKey_key" ON "notifications"("userId", "dedupeKey");

-- CreateIndex
CREATE INDEX "audit_logs_organizationId_timestamp_idx" ON "audit_logs"("organizationId", "timestamp" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_resourceType_resourceId_idx" ON "audit_logs"("resourceType", "resourceId");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_timestamp_idx" ON "audit_logs"("actorId", "timestamp" DESC);

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "labels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "artists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labels" ADD CONSTRAINT "labels_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labels" ADD CONSTRAINT "labels_defaultPartnerId_fkey" FOREIGN KEY ("defaultPartnerId") REFERENCES "distribution_partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artists" ADD CONSTRAINT "artists_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artist_platform_profiles" ADD CONSTRAINT "artist_platform_profiles_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "artists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributors" ADD CONSTRAINT "contributors_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "labels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "distribution_partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_artists" ADD CONSTRAINT "release_artists_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_artists" ADD CONSTRAINT "release_artists_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "artists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracks" ADD CONSTRAINT "tracks_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_artists" ADD CONSTRAINT "track_artists_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "tracks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_artists" ADD CONSTRAINT "track_artists_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "artists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_contributors" ADD CONSTRAINT "track_contributors_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "tracks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_contributors" ADD CONSTRAINT "track_contributors_contributorId_fkey" FOREIGN KEY ("contributorId") REFERENCES "contributors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_assets" ADD CONSTRAINT "release_assets_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_assets" ADD CONSTRAINT "release_assets_derivedFromId_fkey" FOREIGN KEY ("derivedFromId") REFERENCES "release_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_assets" ADD CONSTRAINT "track_assets_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "tracks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_territories" ADD CONSTRAINT "release_territories_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_distribution_rules" ADD CONSTRAINT "release_distribution_rules_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_connections" ADD CONSTRAINT "partner_connections_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "distribution_partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_rules" ADD CONSTRAINT "partner_rules_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "distribution_partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_rules" ADD CONSTRAINT "partner_rules_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "partner_rule_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_rule_versions" ADD CONSTRAINT "partner_rule_versions_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "partner_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "validation_runs" ADD CONSTRAINT "validation_runs_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "validation_issues" ADD CONSTRAINT "validation_issues_runId_fkey" FOREIGN KEY ("runId") REFERENCES "validation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "distribution_partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "partner_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_checkpoints" ADD CONSTRAINT "delivery_checkpoints_deliveryItemId_fkey" FOREIGN KEY ("deliveryItemId") REFERENCES "delivery_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_acknowledgements" ADD CONSTRAINT "partner_acknowledgements_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_job_rows" ADD CONSTRAINT "import_job_rows_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "import_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_daily_records" ADD CONSTRAINT "analytics_daily_records_importId_fkey" FOREIGN KEY ("importId") REFERENCES "analytics_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_report_rows" ADD CONSTRAINT "financial_report_rows_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "financial_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_splits" ADD CONSTRAINT "royalty_splits_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "labels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_splits" ADD CONSTRAINT "royalty_splits_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_splits" ADD CONSTRAINT "royalty_splits_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "tracks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_split_members" ADD CONSTRAINT "royalty_split_members_splitId_fkey" FOREIGN KEY ("splitId") REFERENCES "royalty_splits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rights_cases" ADD CONSTRAINT "rights_cases_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rights_case_events" ADD CONSTRAINT "rights_case_events_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "rights_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rights_case_documents" ADD CONSTRAINT "rights_case_documents_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "rights_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_documents" ADD CONSTRAINT "legal_documents_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotional_campaigns" ADD CONSTRAINT "promotional_campaigns_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "releases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotional_assets" ADD CONSTRAINT "promotional_assets_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "promotional_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

