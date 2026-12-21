import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  TransactWriteCommandInput,
  UpdateCommand,
  UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { getDocumentClient, requireTableName } from "../dynamo/client";
import {
  AccountError,
  cancellationCodes,
  isConditionalFailure,
  rethrowAccountOrDynamo,
} from "./errors";
import {
  ADDRESS_PREFIX,
  DEFAULT_CAPS,
  FAQ_PREFIX,
  MAX_ADDRESSES,
  MAX_FAQS,
  PHONE_SK,
  PRODUCT_PREFIX,
  PROFILE_SK,
  accountPk,
  addressSk,
  createEntityId,
  faqSk,
  igPk,
  isEntityId,
  pagePk,
  phonePk,
  productSk,
} from "./keys";
import {
  AccountPlan,
  AddressWrite,
  CapValue,
  FaqWrite,
  MessageCount,
  ProductPage,
  ProductWrite,
  ProfileWrite,
  PublicAddress,
  PublicFaq,
  PublicProduct,
  PublicProfile,
  ReplyLanguage,
  ScheduleMode,
  ScheduleWindow,
} from "./types";

interface ProfileItem {
  PK: string;
  SK: string;
  entityType: "PROFILE";
  accountId: string;
  email: string;
  businessName: string;
  phoneE164: string;
  /** @deprecated Kept for existing DynamoDB records; no longer written or returned. */
  whatsappBusinessInUse?: boolean;
  plan?: AccountPlan;
  /** Set when the owner cancels: the plan stays active until `planEndsAt`. */
  planCancelledAt?: string;
  /** ISO time the cancelled plan stops working (end of the paid period). */
  planEndsAt?: string;
  contactName: string;
  contactPhoneE164: string | null;
  fiscalCountry?: string | null;
  fiscalId?: string | null;
  scheduleMode: ScheduleMode;
  hours: ScheduleWindow[];
  faqCount: number;
  messagesCount?: MessageCount[];
  /** AI-generated business profile summary (written by stream Lambda only). */
  businessSummary?: string | null;
  scheduleRules?: string | null;
  addressRules?: string | null;
  productRules?: string | null;
  faqRules?: string | null;
  /** Absent on records written before the field existed: read as "auto". */
  replyLanguage?: ReplyLanguage;
  createdAt: string;
  updatedAt: string;
}

export interface MessageQuotaResult {
  allowed: boolean;
  count: number;
  year: number;
  month: number;
  cap: number | "unlimited";
}

interface AddressItem {
  PK: string;
  SK: string;
  entityType: "ADDRESS";
  accountId: string;
  addressId: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postalCode: string | null;
  country: string;
  hours: ScheduleWindow[];
  createdAt: string;
  updatedAt: string;
}

interface ProductItem {
  PK: string;
  SK: string;
  entityType: "PRODUCT";
  accountId: string;
  productId: string;
  name: string;
  description: string | null;
  kind?: "product" | "service";
  priceMinor: number;
  priceRules?: string | null;
  pricingRules?: string | null;
  plans?: Array<{ name: string; priceMinor: number; rules: string | null }>;
  currency: string;
  imageUrls: string[];
  createdAt: string;
  updatedAt: string;
}

interface FaqItem {
  PK: string;
  SK: string;
  entityType: "FAQ";
  accountId: string;
  faqId: string;
  question: string;
  answer: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

export interface AccountStore {
  getProfile(accountId: string): Promise<PublicProfile | null>;
  /** O(1) PHONE#{e164} lookup. Returns the Cognito account id or null. */
  findAccountIdByPhone(phoneE164: string): Promise<string | null>;
  /** O(1) PAGE#{pageId} lookup. Returns the Cognito account id or null. */
  findAccountIdByPageId(pageId: string): Promise<string | null>;
  /** O(1) IG#{igUserId} lookup. Returns the Cognito account id or null. */
  findAccountIdByIgUserId(igUserId: string): Promise<string | null>;
  saveProfile(
    accountId: string,
    email: string,
    input: ProfileWrite,
  ): Promise<{ profile: PublicProfile; created: boolean }>;
  listAddresses(accountId: string): Promise<PublicAddress[]>;
  createAddress(accountId: string, input: AddressWrite): Promise<PublicAddress>;
  getAddress(accountId: string, addressId: string): Promise<PublicAddress | null>;
  saveAddress(
    accountId: string,
    addressId: string,
    input: AddressWrite,
  ): Promise<PublicAddress>;
  deleteAddress(accountId: string, addressId: string): Promise<void>;
  listProducts(
    accountId: string,
    query: { limit: number; cursor?: string },
  ): Promise<ProductPage>;
  createProduct(accountId: string, input: ProductWrite): Promise<PublicProduct>;
  getProduct(accountId: string, productId: string): Promise<PublicProduct | null>;
  saveProduct(
    accountId: string,
    productId: string,
    input: ProductWrite,
  ): Promise<PublicProduct>;
  deleteProduct(accountId: string, productId: string): Promise<void>;
  listFaqs(accountId: string): Promise<PublicFaq[]>;
  createFaq(accountId: string, input: FaqWrite): Promise<PublicFaq>;
  getFaq(accountId: string, faqId: string): Promise<PublicFaq | null>;
  saveFaq(accountId: string, faqId: string, input: FaqWrite): Promise<PublicFaq>;
  deleteFaq(accountId: string, faqId: string): Promise<void>;
  /**
   * Read-only: whether the plan's messagesCap allows another reply this month.
   */
  checkMessageQuota(accountId: string): Promise<MessageQuotaResult>;
  /**
   * Atomically increments the current month's message count on the profile.
   * Call after a reply is sent. Returns whether it was within the plan's messagesCap.
   */
  consumeMessageQuota(accountId: string): Promise<MessageQuotaResult>;
  /**
   * Cancels the plan at the end of the paid period: the plan keeps working
   * until `endsAt`, then reads as no plan. Returns the stored end (an earlier
   * cancellation keeps its original end). Throws NO_PLAN without a plan.
   */
  schedulePlanCancellation(accountId: string, endsAt: string): Promise<string>;
}

export function createStore(
  doc: DynamoDBDocumentClient,
  tableName: string,
): AccountStore {
  return {
    getProfile: (accountId) => getProfile(doc, tableName, accountId),
    findAccountIdByPhone: (phoneE164) =>
      findAccountIdByPhone(doc, tableName, phoneE164),
    findAccountIdByPageId: (pageId) =>
      findAccountIdByPageId(doc, tableName, pageId),
    findAccountIdByIgUserId: (igUserId) =>
      findAccountIdByIgUserId(doc, tableName, igUserId),
    saveProfile: (accountId, email, input) =>
      saveProfile(doc, tableName, accountId, email, input),
    checkMessageQuota: (accountId) =>
      checkMessageQuota(doc, tableName, accountId),
    consumeMessageQuota: (accountId) =>
      consumeMessageQuota(doc, tableName, accountId),
    schedulePlanCancellation: (accountId, endsAt) =>
      schedulePlanCancellation(doc, tableName, accountId, endsAt),
    listAddresses: (accountId) => listAddresses(doc, tableName, accountId),
    createAddress: (accountId, input) => createAddress(doc, tableName, accountId, input),
    getAddress: (accountId, addressId) => getAddress(doc, tableName, accountId, addressId),
    saveAddress: (accountId, addressId, input) =>
      saveAddress(doc, tableName, accountId, addressId, input),
    deleteAddress: (accountId, addressId) =>
      deleteOwnedItem(doc, tableName, accountId, addressSk(addressId), "Address", "ADDRESS_NOT_FOUND"),
    listProducts: (accountId, query) => listProducts(doc, tableName, accountId, query),
    createProduct: (accountId, input) => createProduct(doc, tableName, accountId, input),
    getProduct: (accountId, productId) => getProduct(doc, tableName, accountId, productId),
    saveProduct: (accountId, productId, input) =>
      saveProduct(doc, tableName, accountId, productId, input),
    deleteProduct: (accountId, productId) =>
      deleteOwnedItem(doc, tableName, accountId, productSk(productId), "Product", "PRODUCT_NOT_FOUND"),
    listFaqs: (accountId) => listFaqs(doc, tableName, accountId),
    createFaq: (accountId, input) => createFaq(doc, tableName, accountId, input),
    getFaq: (accountId, faqId) => getFaq(doc, tableName, accountId, faqId),
    saveFaq: (accountId, faqId, input) => saveFaq(doc, tableName, accountId, faqId, input),
    deleteFaq: (accountId, faqId) => deleteFaq(doc, tableName, accountId, faqId),
  };
}

let cached: AccountStore | undefined;

export function defaultStore(): AccountStore {
  if (!cached) cached = createStore(getDocumentClient(), requireTableName());
  return cached;
}

async function getProfile(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
): Promise<PublicProfile | null> {
  const item = await getProfileItem(doc, tableName, accountId);
  return item ? toPublicProfile(item) : null;
}

async function findAccountIdByPhone(
  doc: DynamoDBDocumentClient,
  tableName: string,
  phoneE164: string,
): Promise<string | null> {
  const item = await getItem(doc, tableName, phonePk(phoneE164), PHONE_SK);
  if (!item || typeof item.accountId !== "string" || !item.accountId) return null;
  return item.accountId;
}

async function findAccountIdByPageId(
  doc: DynamoDBDocumentClient,
  tableName: string,
  pageId: string,
): Promise<string | null> {
  const item = await getItem(doc, tableName, pagePk(pageId), PHONE_SK);
  if (!item || typeof item.accountId !== "string" || !item.accountId) return null;
  return item.accountId;
}

async function findAccountIdByIgUserId(
  doc: DynamoDBDocumentClient,
  tableName: string,
  igUserId: string,
): Promise<string | null> {
  const item = await getItem(doc, tableName, igPk(igUserId), PHONE_SK);
  if (!item || typeof item.accountId !== "string" || !item.accountId) return null;
  return item.accountId;
}

async function saveProfile(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  email: string,
  input: ProfileWrite,
): Promise<{ profile: PublicProfile; created: boolean }> {
  const sanitized: ProfileWrite = {
    ...input,
    hours: sanitizeHoursForStorage(input.hours),
  };
  await assertHourProductIds(doc, tableName, accountId, sanitized.hours);
  const current = await getProfileItem(doc, tableName, accountId);
  if (!current) {
    try {
      const profile = await insertProfile(doc, tableName, accountId, email, sanitized);
      return { profile, created: true };
    } catch (error) {
      if (error instanceof AccountError && error.code === "ACCOUNT_EXISTS") {
        const raced = await getProfileItem(doc, tableName, accountId);
        if (!raced) throw error;
        return {
          profile: await replaceProfile(doc, tableName, raced, sanitized),
          created: false,
        };
      }
      rethrowAccountOrDynamo(error);
    }
  }
  return {
    profile: await replaceProfile(doc, tableName, current, sanitized),
    created: false,
  };
}

async function insertProfile(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  email: string,
  input: ProfileWrite,
): Promise<PublicProfile> {
  const timestamp = nowIso();
  const profile = profileItem(accountId, email, input, timestamp, timestamp, 0);
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: tableName,
              Item: profile,
              ConditionExpression: "attribute_not_exists(SK)",
            },
          },
          {
            Put: {
              TableName: tableName,
              Item: phoneItem(accountId, input.phone),
              ConditionExpression: "attribute_not_exists(PK)",
            },
          },
        ],
      }),
    );
  } catch (error) {
    const codes = cancellationCodes(error);
    if (codes?.[0] === "ConditionalCheckFailed") {
      throw new AccountError("Account profile already exists", 409, "ACCOUNT_EXISTS");
    }
    if (codes?.[1] === "ConditionalCheckFailed") {
      throw new AccountError(
        "This phone number is already used by another account",
        409,
        "PHONE_IN_USE",
      );
    }
    rethrowAccountOrDynamo(error);
  }
  return toPublicProfile(profile);
}

async function replaceProfile(
  doc: DynamoDBDocumentClient,
  tableName: string,
  current: ProfileItem,
  input: ProfileWrite,
): Promise<PublicProfile> {
  const timestamp = nowIso();
  const phoneChanged = current.phoneE164 !== input.phone;
  const switchingToBusiness =
    current.scheduleMode !== "business" && input.scheduleMode === "business";
  const hours =
    input.scheduleMode === "business" ? sanitizeHoursForStorage(input.hours) : [];
  const next: ProfileItem = {
    ...current,
    businessName: input.businessName,
    phoneE164: input.phone,
    contactName: input.contactName,
    contactPhoneE164: input.contactPhone,
    fiscalCountry: input.fiscalCountry ?? current.fiscalCountry ?? null,
    fiscalId: input.fiscalId ?? current.fiscalId ?? null,
    scheduleMode: input.scheduleMode,
    hours,
    plan: input.plan === null ? undefined : input.plan,
    scheduleRules: input.scheduleRules ?? current.scheduleRules ?? null,
    addressRules: input.addressRules ?? current.addressRules ?? null,
    productRules: input.productRules ?? current.productRules ?? null,
    faqRules: input.faqRules ?? current.faqRules ?? null,
    replyLanguage: input.replyLanguage ?? current.replyLanguage ?? "auto",
    updatedAt: timestamp,
  };

  let updateExpr =
    "SET businessName = :businessName, phoneE164 = :phoneE164, contactName = :contactName, contactPhoneE164 = :contactPhoneE164, fiscalCountry = :fiscalCountry, fiscalId = :fiscalId, scheduleMode = :scheduleMode, hours = :hours, scheduleRules = :scheduleRules, addressRules = :addressRules, productRules = :productRules, faqRules = :faqRules, replyLanguage = :replyLanguage, updatedAt = :updatedAt REMOVE whatsappBusinessInUse";
  const exprValues: Record<string, unknown> = {
    ":businessName": next.businessName,
    ":phoneE164": next.phoneE164,
    ":contactName": next.contactName,
    ":contactPhoneE164": next.contactPhoneE164,
    ":fiscalCountry": next.fiscalCountry,
    ":fiscalId": next.fiscalId,
    ":scheduleMode": next.scheduleMode,
    ":hours": next.hours,
    ":scheduleRules": next.scheduleRules,
    ":addressRules": next.addressRules,
    ":productRules": next.productRules,
    ":faqRules": next.faqRules,
    ":replyLanguage": next.replyLanguage,
    ":updatedAt": next.updatedAt,
    ":accountId": current.accountId,
    ":currentPhone": current.phoneE164,
  };
  // `plan` is a DynamoDB reserved keyword — must use ExpressionAttributeNames.
  const exprNames: Record<string, string> = {};
  if (input.plan === null) {
    // Unsubscribe: remove plan attribute from DynamoDB
    exprNames["#plan"] = "plan";
    updateExpr = updateExpr.replace(
      "REMOVE whatsappBusinessInUse",
      "REMOVE whatsappBusinessInUse, #plan, planCancelledAt, planEndsAt",
    );
  } else if (input.plan !== undefined) {
    // A new plan (payment) replaces any pending cancellation.
    exprNames["#plan"] = "plan";
    updateExpr = updateExpr.replace(
      " REMOVE whatsappBusinessInUse",
      ", #plan = :plan REMOVE whatsappBusinessInUse, planCancelledAt, planEndsAt",
    );
    exprValues[":plan"] = input.plan;
  }

  const items: TransactItem[] = [
    {
      Update: {
        TableName: tableName,
        Key: { PK: current.PK, SK: current.SK },
        UpdateExpression: updateExpr,
        ConditionExpression: "accountId = :accountId AND phoneE164 = :currentPhone",
        ExpressionAttributeValues: exprValues,
        ...(Object.keys(exprNames).length > 0 && {
          ExpressionAttributeNames: exprNames,
        }),
      },
    },
  ];

  if (phoneChanged) {
    items.push({
      Put: {
        TableName: tableName,
        Item: phoneItem(current.accountId, input.phone),
        ConditionExpression: "attribute_not_exists(PK)",
      },
    });
    items.push({
      Delete: {
        TableName: tableName,
        Key: { PK: phonePk(current.phoneE164), SK: PHONE_SK },
        ConditionExpression: "accountId = :accountId",
        ExpressionAttributeValues: { ":accountId": current.accountId },
      },
    });
  }

  try {
    await doc.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (error) {
    const codes = cancellationCodes(error);
    if (codes) {
      if (codes.some((code) => code === "ValidationError")) {
        rethrowAccountOrDynamo(error);
      }
      if (phoneChanged && codes[1] === "ConditionalCheckFailed") {
        throw new AccountError(
          "This phone number is already used by another account",
          409,
          "PHONE_IN_USE",
        );
      }
      throw new AccountError(
        "Account profile was updated by another request",
        409,
        "PROFILE_CONFLICT",
      );
    }
    rethrowAccountOrDynamo(error);
  }

  if (switchingToBusiness) {
    try {
      await clearAddressHours(doc, tableName, current.accountId, timestamp);
    } catch (error) {
      rethrowAccountOrDynamo(error);
    }
  }
  return toPublicProfile(next);
}

async function listAddresses(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
): Promise<PublicAddress[]> {
  const profile = await requireProfileItem(doc, tableName, accountId);
  const items = await queryPrefix(doc, tableName, accountId, ADDRESS_PREFIX);
  return items
    .map((item) => toPublicAddress(asAddress(item), profile.scheduleMode))
    .sort((left, right) => left.id.localeCompare(right.id));
}

/** Resolve a plan cap, falling back to the default (basic) when no plan is set. */
function resolveCap(
  plan: AccountPlan | undefined,
  field: keyof typeof DEFAULT_CAPS,
): CapValue {
  if (!plan) return DEFAULT_CAPS[field];
  return plan[field];
}

async function createAddress(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  input: AddressWrite,
): Promise<PublicAddress> {
  const profile = await requireProfileItem(doc, tableName, accountId);
  const sanitized: AddressWrite = {
    ...input,
    hours: sanitizeHoursForStorage(input.hours),
  };
  await assertHourProductIds(doc, tableName, accountId, sanitized.hours);
  const cap = resolveCap(profile.plan, "addressesCap");
  const existing = await queryPrefix(doc, tableName, accountId, ADDRESS_PREFIX);
  if (cap !== "unlimited" && existing.length >= cap) {
    throw new AccountError(
      `Address limit reached (${existing.length}/${cap})`,
      409,
      "ADDRESS_LIMIT",
    );
  }
  const timestamp = nowIso();
  const item = addressItem(
    accountId,
    createEntityId(),
    storedAddressHours(profile.scheduleMode, sanitized),
    sanitized,
    timestamp,
    timestamp,
  );
  try {
    await doc.send(
      new PutCommand({
        TableName: tableName,
        Item: item,
        ConditionExpression: "attribute_not_exists(SK)",
      }),
    );
  } catch (error) {
    if (isConditionalFailure(error)) {
      throw new AccountError("Address already exists", 409, "ADDRESS_EXISTS");
    }
    rethrowAccountOrDynamo(error);
  }
  return toPublicAddress(item, profile.scheduleMode);
}

async function getAddress(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  addressId: string,
): Promise<PublicAddress | null> {
  const profile = await requireProfileItem(doc, tableName, accountId);
  const item = await getItem(doc, tableName, accountPk(accountId), addressSk(addressId));
  if (!item) return null;
  return toPublicAddress(asAddress(item), profile.scheduleMode);
}

async function saveAddress(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  addressId: string,
  input: AddressWrite,
): Promise<PublicAddress> {
  const profile = await requireProfileItem(doc, tableName, accountId);
  const sanitized: AddressWrite = {
    ...input,
    hours: sanitizeHoursForStorage(input.hours),
  };
  await assertHourProductIds(doc, tableName, accountId, sanitized.hours);
  const current = await getItem(doc, tableName, accountPk(accountId), addressSk(addressId));
  if (!current) {
    throw new AccountError("Address not found", 404, "ADDRESS_NOT_FOUND");
  }
  const existing = asAddress(current);
  const timestamp = nowIso();
  const hours = storedAddressHours(profile.scheduleMode, sanitized);
  try {
    await updateOwned(doc, {
      TableName: tableName,
      Key: { PK: existing.PK, SK: existing.SK },
      // `region` is a DynamoDB reserved keyword — must use ExpressionAttributeNames.
      UpdateExpression:
        "SET label = :label, line1 = :line1, line2 = :line2, city = :city, #region = :region, postalCode = :postalCode, country = :country, hours = :hours, updatedAt = :updatedAt",
      ConditionExpression: "accountId = :accountId",
      ExpressionAttributeNames: { "#region": "region" },
      ExpressionAttributeValues: {
        ":label": sanitized.label,
        ":line1": sanitized.line1,
        ":line2": sanitized.line2,
        ":city": sanitized.city,
        ":region": sanitized.region,
        ":postalCode": sanitized.postalCode,
        ":country": sanitized.country,
        ":hours": hours,
        ":updatedAt": timestamp,
        ":accountId": accountId,
      },
    }, "Address not found", "ADDRESS_NOT_FOUND");
  } catch (error) {
    rethrowAccountOrDynamo(error);
  }
  return toPublicAddress(
    { ...existing, ...sanitized, hours, updatedAt: timestamp },
    profile.scheduleMode,
  );
}

async function listProducts(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  query: { limit: number; cursor?: string },
): Promise<ProductPage> {
  await requireProfileItem(doc, tableName, accountId);
  const page = await doc.send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      ExpressionAttributeValues: {
        ":pk": accountPk(accountId),
        ":sk": PRODUCT_PREFIX,
      },
      Limit: query.limit,
      ExclusiveStartKey: query.cursor
        ? decodeProductCursor(query.cursor, accountId)
        : undefined,
      ScanIndexForward: true,
    }),
  );
  return {
    items: ((page.Items as Record<string, unknown>[] | undefined) ?? []).map((item) =>
      toPublicProduct(asProduct(item)),
    ),
    nextCursor: encodeCursor(page.LastEvaluatedKey as Record<string, unknown> | undefined),
  };
}

async function createProduct(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  input: ProductWrite,
): Promise<PublicProduct> {
  const profile = await requireProfileItem(doc, tableName, accountId);
  const kind = input.kind ?? "service";
  const capField = kind === "product" ? "productsCap" : "servicesCap";
  const cap = resolveCap(profile.plan, capField);

  if (cap !== "unlimited") {
    const existing = await queryPrefix(doc, tableName, accountId, PRODUCT_PREFIX);
    const count = existing.filter(
      (item) => (item.kind as string | undefined ?? "service") === kind,
    ).length;
    if (count >= cap) {
      throw new AccountError(
        `${kind === "product" ? "Product" : "Service"} limit reached (${count}/${cap})`,
        409,
        kind === "product" ? "PRODUCT_LIMIT" : "SERVICE_LIMIT",
      );
    }
  }

  const timestamp = nowIso();
  const item = productItem(accountId, createEntityId(), input, timestamp, timestamp);
  await doc.send(new PutCommand({ TableName: tableName, Item: item }));
  return toPublicProduct(item);
}

async function getProduct(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  productId: string,
): Promise<PublicProduct | null> {
  await requireProfileItem(doc, tableName, accountId);
  const item = await getItem(doc, tableName, accountPk(accountId), productSk(productId));
  return item ? toPublicProduct(asProduct(item)) : null;
}

async function saveProduct(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  productId: string,
  input: ProductWrite,
): Promise<PublicProduct> {
  await requireProfileItem(doc, tableName, accountId);
  const current = await getItem(doc, tableName, accountPk(accountId), productSk(productId));
  if (!current) throw new AccountError("Product not found", 404, "PRODUCT_NOT_FOUND");
  const existing = asProduct(current);
  const timestamp = nowIso();
  await updateOwned(doc, {
    TableName: tableName,
    Key: { PK: existing.PK, SK: existing.SK },
    UpdateExpression:
      "SET #name = :name, description = :description, #kind = :kind, priceMinor = :priceMinor, priceRules = :priceRules, pricingRules = :pricingRules, plans = :plans, currency = :currency, imageUrls = :imageUrls, updatedAt = :updatedAt",
    ConditionExpression: "accountId = :accountId",
    ExpressionAttributeNames: { "#name": "name", "#kind": "kind" },
    ExpressionAttributeValues: {
      ":name": input.name,
      ":description": input.description,
      ":kind": input.kind ?? "service",
      ":priceMinor": input.priceMinor,
      ":priceRules": input.priceRules ?? null,
      ":pricingRules": input.pricingRules ?? null,
      ":plans": input.plans ?? [],
      ":currency": input.currency,
      ":imageUrls": input.imageUrls,
      ":updatedAt": timestamp,
      ":accountId": accountId,
    },
  }, "Product not found", "PRODUCT_NOT_FOUND");
  return toPublicProduct({
    ...existing,
    ...input,
    kind: input.kind ?? "service",
    priceRules: input.priceRules ?? null,
    pricingRules: input.pricingRules ?? null,
    plans: input.plans ?? [],
    updatedAt: timestamp,
  });
}

async function listFaqs(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
): Promise<PublicFaq[]> {
  await requireProfileItem(doc, tableName, accountId);
  const items = await queryPrefix(doc, tableName, accountId, FAQ_PREFIX);
  return items
    .map((item) => toPublicFaq(asFaq(item)))
    .sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id));
}

async function createFaq(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  input: FaqWrite,
): Promise<PublicFaq> {
  const profile = await requireProfileItem(doc, tableName, accountId);
  const faqCap = resolveCap(profile.plan, "faqsCap");
  // The plan's cap is the limit; MAX_FAQS only bounds an "unlimited" plan.
  const maxFaqs = faqCap === "unlimited" ? MAX_FAQS : faqCap;
  if (profile.faqCount >= maxFaqs) {
    throw new AccountError(`FAQ limit reached (${profile.faqCount}/${maxFaqs})`, 409, "FAQ_LIMIT");
  }
  const timestamp = nowIso();
  const item = faqItem(
    accountId,
    createEntityId(),
    input.question,
    input.answer,
    input.sortOrder ?? profile.faqCount,
    timestamp,
    timestamp,
  );
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: tableName,
              Key: { PK: profile.PK, SK: profile.SK },
              UpdateExpression: "SET faqCount = faqCount + :one, updatedAt = :updatedAt",
              ConditionExpression:
                "accountId = :accountId AND faqCount = :current AND faqCount < :max",
              ExpressionAttributeValues: {
                ":one": 1,
                ":updatedAt": timestamp,
                ":accountId": accountId,
                ":current": profile.faqCount,
                ":max": maxFaqs,
              },
            },
          },
          {
            Put: {
              TableName: tableName,
              Item: item,
              ConditionExpression: "attribute_not_exists(SK)",
            },
          },
        ],
      }),
    );
  } catch (error) {
    const codes = cancellationCodes(error);
    if (codes?.[0] === "ConditionalCheckFailed") {
      const latest = await getProfileItem(doc, tableName, accountId);
      if (!latest) {
        throw new AccountError("Account profile not found", 404, "ACCOUNT_NOT_FOUND");
      }
      if (latest.faqCount >= maxFaqs) {
        throw new AccountError(`FAQ limit reached (${latest.faqCount}/${maxFaqs})`, 409, "FAQ_LIMIT");
      }
      throw new AccountError("FAQ list changed, retry the request", 409, "FAQ_CONFLICT");
    }
    throw error;
  }
  return toPublicFaq(item);
}

async function getFaq(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  faqId: string,
): Promise<PublicFaq | null> {
  await requireProfileItem(doc, tableName, accountId);
  const item = await getItem(doc, tableName, accountPk(accountId), faqSk(faqId));
  return item ? toPublicFaq(asFaq(item)) : null;
}

async function saveFaq(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  faqId: string,
  input: FaqWrite,
): Promise<PublicFaq> {
  await requireProfileItem(doc, tableName, accountId);
  const current = await getItem(doc, tableName, accountPk(accountId), faqSk(faqId));
  if (!current) throw new AccountError("FAQ not found", 404, "FAQ_NOT_FOUND");
  const existing = asFaq(current);
  const timestamp = nowIso();
  const sortOrder = input.sortOrder ?? existing.sortOrder;
  await updateOwned(doc, {
    TableName: tableName,
    Key: { PK: existing.PK, SK: existing.SK },
    UpdateExpression:
      "SET question = :question, answer = :answer, sortOrder = :sortOrder, updatedAt = :updatedAt",
    ConditionExpression: "accountId = :accountId",
    ExpressionAttributeValues: {
      ":question": input.question,
      ":answer": input.answer,
      ":sortOrder": sortOrder,
      ":updatedAt": timestamp,
      ":accountId": accountId,
    },
  }, "FAQ not found", "FAQ_NOT_FOUND");
  return toPublicFaq({
    ...existing,
    question: input.question,
    answer: input.answer,
    sortOrder,
    updatedAt: timestamp,
  });
}

async function deleteFaq(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  faqId: string,
): Promise<void> {
  const profile = await requireProfileItem(doc, tableName, accountId);
  const timestamp = nowIso();
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Delete: {
              TableName: tableName,
              Key: { PK: accountPk(accountId), SK: faqSk(faqId) },
              ConditionExpression: "accountId = :accountId",
              ExpressionAttributeValues: { ":accountId": accountId },
            },
          },
          {
            Update: {
              TableName: tableName,
              Key: { PK: profile.PK, SK: profile.SK },
              UpdateExpression: "SET faqCount = faqCount - :one, updatedAt = :updatedAt",
              ConditionExpression: "accountId = :accountId AND faqCount > :zero",
              ExpressionAttributeValues: {
                ":one": 1,
                ":updatedAt": timestamp,
                ":accountId": accountId,
                ":zero": 0,
              },
            },
          },
        ],
      }),
    );
  } catch (error) {
    const codes = cancellationCodes(error);
    if (codes?.[0] === "ConditionalCheckFailed") {
      throw new AccountError("FAQ not found", 404, "FAQ_NOT_FOUND");
    }
    if (codes?.[1] === "ConditionalCheckFailed") {
      throw new AccountError("FAQ list changed, retry the request", 409, "FAQ_CONFLICT");
    }
    throw error;
  }
}

async function updateOwned(
  doc: DynamoDBDocumentClient,
  input: UpdateCommandInput,
  message: string,
  code: string,
): Promise<void> {
  try {
    await doc.send(new UpdateCommand(input));
  } catch (error) {
    if (isConditionalFailure(error)) throw new AccountError(message, 404, code);
    rethrowAccountOrDynamo(error);
  }
}

async function deleteOwnedItem(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  sortKey: string,
  label: string,
  code: string,
): Promise<void> {
  await requireProfileItem(doc, tableName, accountId);
  try {
    await doc.send(
      new DeleteCommand({
        TableName: tableName,
        Key: { PK: accountPk(accountId), SK: sortKey },
        ConditionExpression: "attribute_exists(SK) AND accountId = :accountId",
        ExpressionAttributeValues: { ":accountId": accountId },
      }),
    );
  } catch (error) {
    if (isConditionalFailure(error)) {
      throw new AccountError(`${label} not found`, 404, code);
    }
    throw error;
  }
}

async function clearAddressHours(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  timestamp: string,
): Promise<void> {
  const items = await queryPrefix(doc, tableName, accountId, ADDRESS_PREFIX);
  await Promise.all(
    items.map(async (item) => {
      const address = asAddress(item);
      if (address.hours.length === 0) return;
      await doc.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: address.PK, SK: address.SK },
          UpdateExpression: "SET hours = :hours, updatedAt = :updatedAt",
          ConditionExpression: "accountId = :accountId",
          ExpressionAttributeValues: {
            ":hours": [],
            ":updatedAt": timestamp,
            ":accountId": accountId,
          },
        }),
      );
    }),
  );
}

async function getProfileItem(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
): Promise<ProfileItem | null> {
  const item = await getItem(doc, tableName, accountPk(accountId), PROFILE_SK);
  if (!item) return null;
  const profile = asProfile(item);
  if (planHasEnded(profile, new Date())) {
    await removeEndedPlan(doc, tableName, profile);
    return withoutPlan(profile);
  }
  return profile;
}

/** A cancelled plan whose paid period is over. */
function planHasEnded(profile: ProfileItem, now: Date): boolean {
  return Boolean(
    profile.plan && profile.planEndsAt && Date.parse(profile.planEndsAt) <= now.getTime(),
  );
}

function withoutPlan(profile: ProfileItem): ProfileItem {
  const next = { ...profile };
  delete next.plan;
  delete next.planCancelledAt;
  delete next.planEndsAt;
  return next;
}

/**
 * Drops a plan whose paid period ended, the first time the profile is read
 * after that. Best effort: readers already treat it as gone either way.
 */
async function removeEndedPlan(
  doc: DynamoDBDocumentClient,
  tableName: string,
  profile: ProfileItem,
): Promise<void> {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: profile.PK, SK: profile.SK },
        UpdateExpression: "REMOVE #plan, planCancelledAt, planEndsAt SET updatedAt = :now",
        ConditionExpression: "planEndsAt = :endsAt",
        ExpressionAttributeNames: { "#plan": "plan" },
        ExpressionAttributeValues: {
          ":endsAt": profile.planEndsAt,
          ":now": nowIso(),
        },
      }),
    );
    console.log("[account] Cancelled plan ended", {
      accountId: profile.accountId,
      plan: profile.plan?.name,
      endedAt: profile.planEndsAt,
    });
  } catch (error) {
    if ((error as { name?: string }).name === "ConditionalCheckFailedException") return;
    console.warn("[account] Could not remove ended plan", {
      accountId: profile.accountId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function schedulePlanCancellation(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  endsAt: string,
): Promise<string> {
  const current = await requireProfileItem(doc, tableName, accountId);
  if (!current.plan) {
    throw new AccountError("No active plan", 400, "NO_ACTIVE_PLAN");
  }
  if (current.planEndsAt) return current.planEndsAt;
  try {
    await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: current.PK, SK: current.SK },
        UpdateExpression:
          "SET planCancelledAt = :now, planEndsAt = :endsAt, updatedAt = :now",
        ConditionExpression: "attribute_exists(#plan) AND attribute_not_exists(planEndsAt)",
        ExpressionAttributeNames: { "#plan": "plan" },
        ExpressionAttributeValues: { ":now": nowIso(), ":endsAt": endsAt },
      }),
    );
    return endsAt;
  } catch (error) {
    if ((error as { name?: string }).name === "ConditionalCheckFailedException") {
      // Cancelled concurrently, or the plan just went away: report what is stored.
      const latest = await getProfileItem(doc, tableName, accountId);
      if (latest?.planEndsAt) return latest.planEndsAt;
      throw new AccountError("No active plan", 400, "NO_ACTIVE_PLAN");
    }
    throw error;
  }
}

async function requireProfileItem(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
): Promise<ProfileItem> {
  const item = await getProfileItem(doc, tableName, accountId);
  if (!item) throw new AccountError("Account profile not found", 404, "ACCOUNT_NOT_FOUND");
  return item;
}

async function getItem(
  doc: DynamoDBDocumentClient,
  tableName: string,
  pk: string,
  sk: string,
): Promise<Record<string, unknown> | null> {
  const result = await doc.send(
    new GetCommand({ TableName: tableName, Key: { PK: pk, SK: sk } }),
  );
  return (result.Item as Record<string, unknown> | undefined) ?? null;
}

async function queryPrefix(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  prefix: string,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: {
          ":pk": accountPk(accountId),
          ":sk": prefix,
        },
        ExclusiveStartKey: startKey,
      }),
    );
    items.push(...((page.Items as Record<string, unknown>[] | undefined) ?? []));
    startKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
    if (items.length > 500) {
      throw new AccountError("Too many records to read at once", 400, "LIMIT_EXCEEDED");
    }
  } while (startKey);
  return items;
}

function storedAddressHours(mode: ScheduleMode, input: AddressWrite): ScheduleWindow[] {
  if (mode === "business") {
    if (input.hours.length > 0) {
      throw new AccountError(
        "Hours belong on the account when scheduleMode is business",
        400,
        "SCHEDULE_MODE_CONFLICT",
      );
    }
    return [];
  }
  return input.hours;
}

function profileItem(
  accountId: string,
  email: string,
  input: ProfileWrite,
  createdAt: string,
  updatedAt: string,
  faqCount: number,
): ProfileItem {
  return {
    PK: accountPk(accountId),
    SK: PROFILE_SK,
    entityType: "PROFILE",
    accountId,
    email,
    businessName: input.businessName,
    phoneE164: input.phone,
    contactName: input.contactName,
    contactPhoneE164: input.contactPhone,
    fiscalCountry: input.fiscalCountry ?? null,
    fiscalId: input.fiscalId ?? null,
    scheduleMode: input.scheduleMode,
    hours:
      input.scheduleMode === "business" ? sanitizeHoursForStorage(input.hours) : [],
    plan: input.plan === null ? undefined : input.plan,
    scheduleRules: input.scheduleRules ?? null,
    addressRules: input.addressRules ?? null,
    productRules: input.productRules ?? null,
    faqRules: input.faqRules ?? null,
    replyLanguage: input.replyLanguage ?? "auto",
    faqCount,
    createdAt,
    updatedAt,
  };
}

/** Reads the current month's usage from a profile item. Throws without a plan. */
function monthlyQuota(
  item: ProfileItem | null,
  now: Date,
): MessageQuotaResult & { existingIndex: number } {
  if (!item) {
    throw new AccountError("Account profile not found", 404, "PROFILE_NOT_FOUND");
  }
  if (!item.plan) {
    throw new AccountError("No active plan", 403, "NO_PLAN");
  }
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1; // 1-based
  const cap = item.plan.messagesCap;
  const existingIndex = (item.messagesCount ?? []).findIndex(
    (mc) => mc.year === year && mc.month === month,
  );
  const count = existingIndex >= 0 ? item.messagesCount![existingIndex].count : 0;
  const allowed = cap === "unlimited" || count < cap;
  return { allowed, count, year, month, cap, existingIndex };
}

/**
 * Read-only: whether the account may send another reply this month.
 * Called before doing any AI work so capped accounts cost nothing.
 */
async function checkMessageQuota(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
): Promise<MessageQuotaResult> {
  const item = await getProfileItem(doc, tableName, accountId);
  const { existingIndex: _index, ...quota } = monthlyQuota(item, new Date());
  return quota;
}

/**
 * Atomically increments the current month's message count on the profile.
 * Called only after a reply was actually sent, so customers pay for replies,
 * not for ignored, off-topic or failed messages.
 * Uses an optimistic-lock retry loop.
 * The messagesCount array stores per-month counts: [{year, month, count}, ...].
 * We keep only the current month entry (old months are pruned on write).
 */
async function consumeMessageQuota(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
): Promise<MessageQuotaResult> {
  const now = new Date();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const item = await getProfileItem(doc, tableName, accountId);
    const { allowed, count: current, year, month, cap, existingIndex } =
      monthlyQuota(item, now);

    if (!allowed) {
      return { allowed: false, count: current, year, month, cap };
    }

    const next = current + 1;
    // Build updated array: replace current month entry, drop old months
    const updated: MessageCount[] = [{ year, month, count: next }];

    try {
      if (existingIndex >= 0) {
        // Current month entry exists — CAS on its count so concurrent
        // replies cannot overwrite each other's increment.
        await doc.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: accountPk(accountId), SK: PROFILE_SK },
            UpdateExpression:
              "SET messagesCount = :updated, updatedAt = :updatedAt",
            ConditionExpression: `attribute_exists(PK) AND messagesCount[${existingIndex}].#count = :current`,
            ExpressionAttributeNames: { "#count": "count" },
            ExpressionAttributeValues: {
              ":updated": updated,
              ":updatedAt": new Date().toISOString(),
              ":current": current,
            },
          }),
        );
      } else {
        // No current month entry yet — array may be missing, empty, or
        // contain only stale months (month-transition case).
        const currentSize = (item?.messagesCount ?? []).length;
        await doc.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: accountPk(accountId), SK: PROFILE_SK },
            UpdateExpression:
              "SET messagesCount = :updated, updatedAt = :updatedAt",
            ConditionExpression:
              "attribute_exists(PK) AND (attribute_not_exists(messagesCount) OR size(messagesCount) = :currentSize)",
            ExpressionAttributeValues: {
              ":updated": updated,
              ":updatedAt": new Date().toISOString(),
              ":currentSize": currentSize,
            },
          }),
        );
      }
      return { allowed: true, count: next, year, month, cap };
    } catch (error) {
      if (!isConditionalFailure(error)) rethrowAccountOrDynamo(error);
    }
  }

  throw new AccountError(
    "Failed to update message quota",
    500,
    "INTERNAL_ERROR",
  );
}

function phoneItem(accountId: string, phone: string) {
  return {
    PK: phonePk(phone),
    SK: PHONE_SK,
    entityType: "PHONE",
    accountId,
    phoneE164: phone,
  };
}

function addressItem(
  accountId: string,
  addressId: string,
  hours: ScheduleWindow[],
  input: AddressWrite,
  createdAt: string,
  updatedAt: string,
): AddressItem {
  return {
    PK: accountPk(accountId),
    SK: addressSk(addressId),
    entityType: "ADDRESS",
    accountId,
    addressId,
    label: input.label,
    line1: input.line1,
    line2: input.line2,
    city: input.city,
    region: input.region,
    postalCode: input.postalCode,
    country: input.country,
    hours,
    createdAt,
    updatedAt,
  };
}

function productItem(
  accountId: string,
  productId: string,
  input: ProductWrite,
  createdAt: string,
  updatedAt: string,
): ProductItem {
  return {
    PK: accountPk(accountId),
    SK: productSk(productId),
    entityType: "PRODUCT",
    accountId,
    productId,
    name: input.name,
    description: input.description,
    kind: input.kind ?? "service",
    priceMinor: input.priceMinor,
    priceRules: input.priceRules ?? null,
    pricingRules: input.pricingRules ?? null,
    plans: input.plans ?? [],
    currency: input.currency,
    imageUrls: input.imageUrls,
    createdAt,
    updatedAt,
  };
}

function faqItem(
  accountId: string,
  faqId: string,
  question: string,
  answer: string,
  sortOrder: number,
  createdAt: string,
  updatedAt: string,
): FaqItem {
  return {
    PK: accountPk(accountId),
    SK: faqSk(faqId),
    entityType: "FAQ",
    accountId,
    faqId,
    question,
    answer,
    sortOrder,
    createdAt,
    updatedAt,
  };
}

function toPublicProfile(item: ProfileItem): PublicProfile {
  return {
    accountId: item.accountId,
    email: item.email,
    businessName: item.businessName,
    phone: item.phoneE164,
    contactName: item.contactName,
    contactPhone: item.contactPhoneE164,
    fiscalCountry: item.fiscalCountry ?? null,
    fiscalId: item.fiscalId ?? null,
    scheduleMode: item.scheduleMode,
    hours: item.scheduleMode === "business" ? normalizeHours(item.hours) : [],
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    plan: item.plan ?? null,
    planCancelledAt: item.plan ? item.planCancelledAt ?? null : null,
    planEndsAt: item.plan ? item.planEndsAt ?? null : null,
    messagesCount: item.messagesCount ?? [],
    businessSummary: item.businessSummary ?? null,
    scheduleRules: item.scheduleRules ?? null,
    addressRules: item.addressRules ?? null,
    productRules: item.productRules ?? null,
    faqRules: item.faqRules ?? null,
    replyLanguage: item.replyLanguage ?? "auto",
  };
}

function toPublicAddress(item: AddressItem, mode: ScheduleMode): PublicAddress {
  return {
    id: item.addressId,
    label: item.label,
    line1: item.line1,
    line2: item.line2,
    city: item.city,
    region: item.region,
    postalCode: item.postalCode,
    country: item.country,
    hours: mode === "per_address" ? normalizeHours(item.hours) : [],
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function normalizeHours(hours: ScheduleWindow[] | undefined): ScheduleWindow[] {
  return sanitizeHoursForStorage(Array.isArray(hours) ? hours : []);
}

/**
 * Persist only real product links. Omitting productId means "all services".
 * Nested `productId: null` on Dynamo list maps has caused DocumentClient/
 * ValidationException 500s, so strip null/empty before every write.
 */
function sanitizeHoursForStorage(hours: ScheduleWindow[]): ScheduleWindow[] {
  return hours.map((window) => {
    const next: ScheduleWindow = {
      dayOfWeek: window.dayOfWeek,
      start: window.start,
      end: window.end,
    };
    if (typeof window.productId === "string" && window.productId.trim()) {
      next.productId = window.productId.trim();
    }
    return next;
  });
}

async function assertHourProductIds(
  doc: DynamoDBDocumentClient,
  tableName: string,
  accountId: string,
  hours: ScheduleWindow[],
): Promise<void> {
  const ids = [
    ...new Set(
      hours
        .map((window) => window.productId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  for (const productId of ids) {
    const item = await getItem(doc, tableName, accountPk(accountId), productSk(productId));
    if (!item || item.entityType !== "PRODUCT") {
      throw new AccountError(
        "hours.productId must refer to a product on this account",
        400,
        "INVALID_HOURS",
        { field: "productId", productId },
      );
    }
  }
}

function toPublicProduct(item: ProductItem): PublicProduct {
  return {
    id: item.productId,
    name: item.name,
    description: item.description,
    kind: item.kind ?? "service",
    priceMinor: item.priceMinor,
    priceRules: item.priceRules ?? null,
    pricingRules: item.pricingRules ?? null,
    plans: item.plans ?? [],
    currency: item.currency,
    imageUrls: item.imageUrls ?? [],
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function toPublicFaq(item: FaqItem): PublicFaq {
  return {
    id: item.faqId,
    question: item.question,
    answer: item.answer,
    sortOrder: item.sortOrder,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function asProfile(item: Record<string, unknown>): ProfileItem {
  if (item.entityType !== "PROFILE" || typeof item.accountId !== "string") {
    throw corrupt();
  }
  return item as unknown as ProfileItem;
}

function asAddress(item: Record<string, unknown>): AddressItem {
  if (item.entityType !== "ADDRESS" || typeof item.addressId !== "string") throw corrupt();
  return item as unknown as AddressItem;
}

function asProduct(item: Record<string, unknown>): ProductItem {
  if (item.entityType !== "PRODUCT" || typeof item.productId !== "string") throw corrupt();
  return item as unknown as ProductItem;
}

function asFaq(item: Record<string, unknown>): FaqItem {
  if (item.entityType !== "FAQ" || typeof item.faqId !== "string") throw corrupt();
  return item as unknown as FaqItem;
}

function corrupt(): AccountError {
  return new AccountError("Stored account data is invalid", 500, "DATA_CORRUPT");
}

function encodeCursor(key: Record<string, unknown> | undefined): string | null {
  if (!key) return null;
  return Buffer.from(JSON.stringify({ PK: key.PK, SK: key.SK }), "utf8").toString("base64url");
}

function decodeProductCursor(cursor: string, accountId: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new AccountError("Invalid cursor", 400, "INVALID_CURSOR");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AccountError("Invalid cursor", 400, "INVALID_CURSOR");
  }
  const key = parsed as Record<string, unknown>;
  const pk = accountPk(accountId);
  const sk = key.SK;
  if (
    key.PK !== pk ||
    typeof sk !== "string" ||
    !sk.startsWith(PRODUCT_PREFIX) ||
    !isEntityId(sk.slice(PRODUCT_PREFIX.length))
  ) {
    throw new AccountError("Invalid cursor", 400, "INVALID_CURSOR");
  }
  return { PK: pk, SK: sk };
}

function nowIso(): string {
  return new Date().toISOString();
}
