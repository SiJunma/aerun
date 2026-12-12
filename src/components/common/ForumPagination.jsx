import React from 'react';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';

/**
 * Shared forum-styled pagination component.
 *
 * Props:
 *   currentPage  {number}   — active page (1-based)
 *   totalPages   {number}   — total number of pages
 *   onPageChange {function} — callback(newPage)
 *   className    {string?}  — extra class for the wrapper
 */
const ForumPagination = ({ currentPage, totalPages, onPageChange, className = '', centered = false }) => {
  if (totalPages <= 1) return null;

  const maxVisible = 5;
  let startPage = Math.max(1, currentPage - Math.floor(maxVisible / 2));
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);

  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  const pages = [];
  for (let i = startPage; i <= endPage; i++) {
    pages.push(i);
  }

  // Only show first/prev arrows if current range doesn't include 1
  // Only show next/last arrows if current range doesn't include last

  const firstDisabled = currentPage === 1;
  const lastDisabled = currentPage === totalPages;

  return (
    <ul className={`forum-pagination ${centered ? 'forum-pagination-centered' : ''} ${className}`}>
      <li className={`page-item first${firstDisabled ? ' disabled' : ''}`}>
        {firstDisabled ? (
          <span className="page-link">
            <span aria-hidden="true"><ChevronsLeft size={16} /></span>
            <span className="forum-pagination__sr-only">First</span>
          </span>
        ) : (
          <button
            type="button"
            className="page-link"
            onClick={() => onPageChange(1)}
          >
            <span aria-hidden="true"><ChevronsLeft size={16} /></span>
            <span className="forum-pagination__sr-only">First</span>
          </button>
        )}
      </li>

      {startPage > 1 && (
        <li className="page-item disabled">
          <span className="page-link">
            <span aria-hidden="true">…</span>
            <span className="forum-pagination__sr-only">More</span>
          </span>
        </li>
      )}

      {pages.map((p) => (
        <li key={p} className={`page-item${p === currentPage ? ' active' : ''}`}>
          {p === currentPage ? (
            <span className="page-link" aria-current="page">
              {p}
              <span className="forum-pagination__sr-only">(current)</span>
            </span>
          ) : (
            <button
              type="button"
              className="page-link"
              onClick={() => onPageChange(p)}
            >
              {p}
            </button>
          )}
        </li>
      ))}

      {endPage < totalPages && (
        <li className="page-item disabled">
          <span className="page-link">
            <span aria-hidden="true">…</span>
            <span className="forum-pagination__sr-only">More</span>
          </span>
        </li>
      )}

      <li className={`page-item last${lastDisabled ? ' disabled' : ''}`}>
        {lastDisabled ? (
          <span className="page-link">
            <span aria-hidden="true"><ChevronsRight size={16} /></span>
            <span className="forum-pagination__sr-only">Last</span>
          </span>
        ) : (
          <button
            type="button"
            className="page-link"
            onClick={() => onPageChange(totalPages)}
          >
            <span aria-hidden="true"><ChevronsRight size={16} /></span>
            <span className="forum-pagination__sr-only">Last</span>
          </button>
        )}
      </li>
    </ul>
  );
};

export default ForumPagination;
