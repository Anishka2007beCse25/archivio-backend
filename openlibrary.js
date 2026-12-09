
export async function getPopularBooks() {
    const response = await fetch(
        'https://openlibrary.org/search.json?q=popular&limit=20'
    );

    if (!response.ok) {
        throw new Error('Failed to fetch books from Open Library');
    }

    const data = await response.json();

    return data.docs;
}
