# Respondí AI architecture

How Respondí handles each customer message today, and what data it uses along the way.

## 1. AI flow

1. **Input Guardrails**
2. **Routing**
   - 2.1 Memory load
   - 2.2 Classification
3. **Retrieval**
4. **Generation**
5. **Post-processing**
   - 5.1 Delivery
   - 5.2 Memory update
   - 5.3 Usage metering
   - 5.4 Escalation

### 1. Input Guardrails

Rules in code, with no LLM, that decide whether Respondí should handle the message at all. They ignore what isn't a new customer message (read receipts, duplicate deliveries from Meta, echoes of messages the business sent), find which business the message belongs to, stay quiet for one hour when the owner is answering the chat by hand, avoid bot-to-bot loops, and stop when the business has no plan or has used up its messages. They are cheap and predictable, and they run before any LLM call is paid for. Today they only cover business rules. Content rules (spam, attempts to manipulate the bot) don't exist yet.

### 2. Routing

Decides what the message needs before any answer is written.

**2.1 Memory load.** Loads the conversation with this customer from the last hour. It lets Respondí understand follow-ups like "¿y cuánto cuesta?" and is used by both Classification and Generation.

**2.2 Classification.** One LLM call reads the message with the conversation and a short business summary. It decides whether the message is about the business, which data sections are needed (profile, products, addresses, hours, FAQs), the customer's language, whether the owner should step in (wants to buy, special request, complaint, asked for a person) and what topic it is about. Messages that aren't about the business ("hola", "jajaja") stop here without a reply. The owner still gets an alert if the customer asked for a person.

### 3. Retrieval

Loads from the business's own data only the sections the router picked. FAQs are always included. Today this loads whole sections: all addresses, all FAQs, up to 50 products. There's no search within a section yet.

### 4. Generation

A second LLM call writes the reply using only the retrieved data, the conversation and the business summary, in the customer's language. It never invents. When the data doesn't cover the question, it abstains. Respondí then sends a friendly "we'll get back to you" message, a shorter one the second time, and stays quiet after that. Later this step becomes the agent: with skills (reception, sales, booking, after-sales) and tools to act (search stock, check available slots, create an order or appointment).

### 5. Post-processing

Everything that happens once the reply is decided.

**5.1 Delivery.** Formats the reply for the channel (for example, WhatsApp bold and lists) and sends it through the business's own WhatsApp, Messenger or Instagram connection.

**5.2 Memory update.** Saves the customer's message and the reply into the conversation. It is deleted one hour after the last message.

**5.3 Usage metering.** Counts the sent reply against the plan's monthly messages.

**5.4 Escalation.** When the owner should step in, or Respondí couldn't answer, leaves an alert in the owner's Avisos screen with the reason, topic and catalog items mentioned. It never stores the text of the messages. The alert is marked as handled when the owner replies in the chat or marks it by hand.

## 2. Data management

Every read today is a direct lookup in DynamoDB: a read by key, or a query that loads all items of an account. There is no search mechanism (by meaning, attribute or text) yet.

**Role** says how the data is used:

- **Control:** used only by code, to allow, stop or record. Never reaches the LLM.
- **Memory:** the conversation itself. Short-lived (one hour).
- **Context:** given to the LLM to understand or answer.

The conversation is both **Memory** and **Context**.

| # | Data | How it's fetched | When | Role | Used for |
|---|---|---|---|---|---|
| 1 | Message ID record | Conditional write that fails if the ID already exists (kept eight days) | 1. Input Guardrails | Control | Ignore duplicate deliveries from Meta |
| 2 | Business behind the number or page | Read by key (WhatsApp number, page ID or Instagram ID → account) | 1. Input Guardrails | Control | Know which business the message belongs to |
| 3 | Owner pause and loop lock | Read by key (business + customer) | 1. Input Guardrails | Control | Stay quiet while the owner handles the chat; avoid bot-to-bot loops |
| 4 | Plan and message usage | Read from the account profile | 1. Input Guardrails | Control | Stop when there's no plan or the cap is reached |
| 5 | Conversation (last hour) | Latest item for business + customer, skipping expired ones | 2.1 Memory load | Memory + Context | Understand follow-ups in Classification and Generation |
| 6 | Business summary and reply-language setting | Read the profile | 2.2 Classification | Context | Classify with a sense of what the business is; choose the reply language |
| 7 | Profile (name, contact, hours, schedule rules) | Read the profile | 3. Retrieval, if the router asked for it | Context | Facts for Generation |
| 8 | Products and services | All items of the account, up to 50 | 3. Retrieval, if the router asked for it | Context | Facts for Generation |
| 9 | Addresses | All items of the account | 3. Retrieval, if the router asked for it | Context | Facts for Generation |
| 10 | FAQs | All items of the account | 3. Retrieval, always | Context | Facts for Generation |
| 11 | Channel connection (access token) | Read by account | 5.1 Delivery | Control | Send through the business's own channel |

**Written in Post-processing:**

| Data | Step | Role | Kept for |
|---|---|---|---|
| Conversation (customer message + reply) | 5.2 Memory update | Memory | One hour after the last message |
| Loop lock | 5.1 Delivery | Control | One hour |
| Sent message ID | 5.1 Delivery | Control | Eight days, to recognize the echo of our own reply |
| Message count | 5.3 Usage metering | Control | Current billing period |
| Alert (identifier, name, reasons, topic, catalog items) | 5.4 Escalation | Control | Seven days |

### Notes for what comes next

- **Retrieval needs real search.** Loading whole sections works for small catalogs, but not for a store with hundreds of items (stage 2: inventory and search).
- **Skills add a new kind of data: live data fetched by tools during Generation** (available slots, stock, order status). The agent asks for it when it needs it, instead of it being loaded beforehand.
- The profile is read twice (rows 6 and 7). It's a small inefficiency that could be merged.
