const USER_TABLE = '"user"';

interface CommentListOptions {
  sort?: 'latest' | 'oldest' | 'hot';
  cursorCondition?: string;
  direction?: 'ASC' | 'DESC';
}

type CommentPageValue = string | number;

function authorSelectExpr(alias = 'u', profileAlias = 'p') {
  return `jsonb_build_object('id', ${alias}.id, 'name', ${alias}.name, 'nickname', ${profileAlias}.nickname, 'avatarUrl', ${profileAlias}.avatar_url) author`;
}

function articleSelectExpr(alias = 'a') {
  return `jsonb_build_object('id', ${alias}.id, 'title', ${alias}.title) article`;
}

function replyToSelectExpr() {
  return `(SELECT jsonb_build_object('id', ru.id, 'name', ru.name, 'content', rc.content)
      FROM comment rc
      LEFT JOIN ${USER_TABLE} ru ON ru.id = rc.user_id
      WHERE rc.id = c.reply_id) AS "replyTo"`;
}

export function buildGetCommentListSql({ sort, cursorCondition = '', direction = 'DESC' }: CommentListOptions) {
  const author = authorSelectExpr();

  if (sort === 'hot') {
    return `
      SELECT hot_comments.*
      FROM (
        SELECT
            c.id,
            c.content,
            c.status,
            c.create_at AS "createAt",
            ${author},
            (SELECT COUNT(*) FROM comment_like cl WHERE cl.comment_id = c.id) likes,
            (SELECT COUNT(*) FROM comment r WHERE r.comment_id = c.id) AS "replyCount"
        FROM comment c
        LEFT JOIN ${USER_TABLE} u ON u.id = c.user_id
        LEFT JOIN profile p ON u.id = p.user_id
        WHERE c.article_id = ?
          AND c.comment_id IS NULL
      ) hot_comments
      WHERE 1 = 1
        ${cursorCondition}
      ORDER BY hot_comments.likes DESC, hot_comments."replyCount" DESC, hot_comments."createAt" DESC, hot_comments.id DESC
      LIMIT ?
    `;
  }

  return `
    SELECT
        c.id,
        c.content,
        c.status,
        c.create_at AS "createAt",
        ${author},
        (SELECT COUNT(*) FROM comment_like cl WHERE cl.comment_id = c.id) likes,
        (SELECT COUNT(*) FROM comment r WHERE r.comment_id = c.id) AS "replyCount"
    FROM comment c
    LEFT JOIN ${USER_TABLE} u ON u.id = c.user_id
    LEFT JOIN profile p ON u.id = p.user_id
    WHERE c.article_id = ?
        AND c.comment_id IS NULL
        ${cursorCondition}
    ORDER BY c.create_at ${direction}, c.id ${direction}
    LIMIT ?
  `;
}

export function buildGetUserCommentListSql() {
  const author = authorSelectExpr();
  const article = articleSelectExpr();

  return `
    SELECT
        c.id,
        c.content,
        c.status,
        c.create_at AS "createAt",
        c.update_at AS "updateAt",
        c.article_id AS "articleId",
        a.title AS "articleTitle",
        ${author},
        ${article},
        (SELECT COUNT(*) FROM comment_like cl WHERE cl.comment_id = c.id) likes
    FROM comment c
    LEFT JOIN ${USER_TABLE} u ON u.id = c.user_id
    LEFT JOIN profile p ON u.id = p.user_id
    LEFT JOIN article a ON a.id = c.article_id
    WHERE c.user_id = ?
    ORDER BY c.create_at DESC, c.id DESC
    LIMIT ? OFFSET ?
  `;
}

export function buildGetUserCommentCountSql() {
  return 'SELECT COUNT(*) AS total FROM comment WHERE user_id = ?';
}

export function buildUserCommentListExecuteParams(
  userId: unknown,
  offset: CommentPageValue,
  limit: CommentPageValue,
): [userId: unknown, limit: CommentPageValue, offset: CommentPageValue] {
  return [userId, limit, offset];
}

/**
 * 一页有 5 条评论时，用一次查询取回这 5 条评论的回复预览。
 * unnest 把评论 ID 数组拆成一行一个 ID，LATERAL 让右边的子查询用上当前 ID。
 * LIMIT 放在子查询里，所以每条评论各取前 N 条回复。
 */
export function buildGetReplyPreviewsSql() {
  const author = authorSelectExpr();
  const replyTo = replyToSelectExpr();

  return `
    SELECT preview.*
    FROM unnest(?::bigint[]) AS parent(id)
    CROSS JOIN LATERAL (
      SELECT
          c.id,
          c.content,
          c.status,
          c.comment_id cid,
          c.reply_id rid,
          c.create_at AS "createAt",
          ${author},
          (SELECT COUNT(*) FROM comment_like cl WHERE cl.comment_id = c.id) likes,
          ${replyTo}
      FROM comment c
      LEFT JOIN ${USER_TABLE} u ON u.id = c.user_id
      LEFT JOIN profile p ON p.user_id = u.id
      WHERE c.comment_id = parent.id
      ORDER BY c.create_at ASC, c.id ASC
      LIMIT ?
    ) AS preview
    ORDER BY parent.id, preview."createAt", preview.id;
  `;
}

export function buildGetRepliesSql({ cursorCondition = '' }: Pick<CommentListOptions, 'cursorCondition'>) {
  const author = authorSelectExpr();
  const replyTo = replyToSelectExpr();

  return `
    SELECT
        c.id,
        c.content,
        c.status,
        c.comment_id cid,
        c.reply_id rid,
        c.create_at AS "createAt",
        ${author},
        (SELECT COUNT(*) FROM comment_like cl WHERE cl.comment_id = c.id) likes,
        ${replyTo}
    FROM comment c
    LEFT JOIN ${USER_TABLE} u ON u.id = c.user_id
    LEFT JOIN profile p ON u.id = p.user_id
    WHERE c.comment_id = ?
        ${cursorCondition}
    ORDER BY c.create_at ASC, c.id ASC
    LIMIT ?
  `;
}

export function buildGetCommentByIdSql() {
  const author = authorSelectExpr();
  const replyTo = replyToSelectExpr();

  return `
    SELECT
        c.id,
        c.content,
        c.status,
        c.comment_id cid,
        c.reply_id rid,
        c.article_id AS "articleId",
        c.create_at AS "createAt",
        ${author},
        (SELECT COUNT(*) FROM comment_like cl WHERE cl.comment_id = c.id) likes,
        ${replyTo}
    FROM comment c
    LEFT JOIN ${USER_TABLE} u ON u.id = c.user_id
    LEFT JOIN profile p ON u.id = p.user_id
    WHERE c.id = ?
  `;
}

export function buildGetCommentAuthorSql() {
  return 'SELECT user_id AS "authorId" FROM comment WHERE id = ? LIMIT 1;';
}

export function buildAddCommentSql() {
  return 'INSERT INTO comment (user_id, article_id, content) VALUES (?, ?, ?) RETURNING id;';
}

export function buildAddReplySql(hasReplyId: boolean) {
  if (hasReplyId) {
    return 'INSERT INTO comment (user_id, article_id, comment_id, reply_id, content) VALUES (?, ?, ?, ?, ?) RETURNING id;';
  }
  return 'INSERT INTO comment (user_id, article_id, comment_id, content) VALUES (?, ?, ?, ?) RETURNING id;';
}
